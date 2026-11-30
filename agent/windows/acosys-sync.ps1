# Toko Santri - agen sinkron ACOSYS -> cloud (dipasang di PC kasir tiap toko).
# Kompatibel Windows PowerShell 2.0 (Windows 7) ke atas. Tidak mengubah ACOSYS:
# hanya membaca 7 tabel lewat user MySQL khusus-baca, lalu MENGIRIM KELUAR lewat
# HTTPS. Tidak membuka port apa pun.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File acosys-sync.ps1 [-DryRun]
#
# Mode folder (Lenovo, manual): kirim file tabel dari FOLDER SALINAN, tanpa user
# MySQL/sandi. Folder yang sedang ditulis (berubah < 10 menit) ditolak.
#   ... acosys-sync.ps1 -Folder "E:\data_acosys\toko_santri_gading231026" -Cabang Gading
#
# Konfigurasi: config.ps1 (lihat config.example.ps1). Rahasia: setup-secrets.ps1.
param([switch]$DryRun, [string]$DumpFile = '', [string]$Folder = '', [string]$Cabang = '')

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Definition
. (Join-Path $Here 'config.ps1')
$LogFile = Join-Path $Here 'agent.log'
if ($Cabang) { $Branch = $Cabang }
if (-not (Get-Variable Branch -ErrorAction SilentlyContinue) -or @('Gading', 'Palur') -notcontains $Branch) {
  throw 'Cabang harus Gading atau Palur (config.ps1 atau -Cabang).'
}
$Tables = @('barang', 'jenisbarang', 'supplier', 'stock', 'pembelian', 'detailbeli', 'penjualan')
# Nama folder salinan harus menunjukkan cabangnya (mencegah data Palur terkirim sebagai Gading).
$BranchPattern = @{ 'Gading' = 'gad'; 'Palur' = 'palur' }
# Folder database AKTIF di datadir MySQL: tidak boleh dikirim langsung, pakai salinannya.
$ActiveDbFolders = @('toko_santri_gading', 'santri_palur')

function Test-FolderBranch([string]$Path, [string]$Name) {
  $leaf = Split-Path -Leaf $Path
  if ($ActiveDbFolders -contains $leaf.ToLower().Trim()) { return $false }
  $mine = $leaf.ToLower().Contains($BranchPattern[$Name])
  $other = $BranchPattern.Keys | Where-Object { $_ -ne $Name } | Where-Object { $leaf.ToLower().Contains($BranchPattern[$_]) }
  return ($mine -and -not $other)
}

function Write-Log([string]$Message) {
  $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $Message
  Add-Content -Path $LogFile -Value $line
  Write-Host $line
}

# Rahasia terenkripsi DPAPI (hanya akun Windows yang membuatnya bisa membuka).
# Untuk uji di luar Windows: env TSYNC_<NAMA> mengganti file.
function Read-Secret([string]$Name) {
  $override = [Environment]::GetEnvironmentVariable('TSYNC_' + $Name.ToUpper())
  if ($override) { return $override }
  $file = Join-Path $Here ('secret-' + $Name + '.txt')
  if (-not (Test-Path $file)) { throw "Rahasia '$Name' belum dibuat. Jalankan setup-secrets.ps1." }
  $secure = Get-Content $file | ConvertTo-SecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

function New-Dump([string]$WorkDir) {
  $target = Join-Path $WorkDir 'dump.sql'
  if ($DumpFile) { Copy-Item $DumpFile $target; return $target }
  # Sandi lewat file opsi sementara (bukan argumen) agar tidak terlihat di daftar proses.
  $cnf = Join-Path $WorkDir 'client.cnf'
  $content = "[client]`r`nuser=$MysqlUser`r`npassword=" + (Read-Secret 'mysql') + "`r`nhost=localhost`r`n"
  [IO.File]::WriteAllText($cnf, $content, [Text.Encoding]::ASCII)
  $exe = Join-Path $MysqlBin 'mysqldump.exe'
  $common = @("--defaults-extra-file=$cnf", '--default-character-set=latin1', '--skip-comments', '--add-drop-table', '--lock-tables')
  $master = Join-Path $WorkDir 'master.sql'
  & $exe @common "--result-file=$master" $Database barang jenisbarang supplier stock pembelian detailbeli
  if ($LASTEXITCODE -ne 0) { throw "mysqldump (master) gagal, kode $LASTEXITCODE" }
  $sales = Join-Path $WorkDir 'penjualan.sql'
  & $exe @common "--result-file=$sales" '--where=TGL >= DATE_SUB(CURDATE(), INTERVAL 400 DAY)' $Database penjualan
  if ($LASTEXITCODE -ne 0) { throw "mysqldump (penjualan) gagal, kode $LASTEXITCODE" }
  Remove-Item $cnf -Force
  $out = [IO.File]::Create($target)
  try {
    foreach ($part in @($master, $sales)) { $bytes = [IO.File]::ReadAllBytes($part); $out.Write($bytes, 0, $bytes.Length) }
  } finally { $out.Close() }
  return $target
}

# Mode folder: penanda TSFOLDER1, lalu per file "nama<TAB>panjang<LF>" + isi.
# Hanya 7 tabel x (.frm, .MYD, .MYI); tabel sandi/pelanggan tidak pernah dibaca.
function New-FolderPayload([string]$Path) {
  if (-not (Test-Path $Path)) { throw "Folder tidak ditemukan: $Path" }
  $limit = (Get-Date).AddMinutes(-10)
  $buffer = New-Object IO.MemoryStream
  $magic = [Text.Encoding]::ASCII.GetBytes("TSFOLDER1`n")
  $buffer.Write($magic, 0, $magic.Length)
  foreach ($table in $Tables) {
    foreach ($ext in @('frm', 'MYD', 'MYI')) {
      $file = Join-Path $Path ($table + '.' + $ext)
      if (-not (Test-Path $file)) { throw "File tabel tidak ada: $file" }
      if ((Get-Item $file).LastWriteTime -gt $limit) {
        throw "Folder sedang dipakai/ditulis ($table.$ext baru berubah). Pilih folder SALINAN, bukan database aktif."
      }
      $bytes = [IO.File]::ReadAllBytes($file)
      $header = [Text.Encoding]::ASCII.GetBytes($table + '.' + $ext + "`t" + $bytes.Length + "`n")
      $buffer.Write($header, 0, $header.Length)
      $buffer.Write($bytes, 0, $bytes.Length)
    }
  }
  return ,$buffer.ToArray()
}

function Compress-Bytes([byte[]]$Raw) {
  $buffer = New-Object IO.MemoryStream
  $gzip = New-Object IO.Compression.GZipStream($buffer, [IO.Compression.CompressionMode]::Compress)
  $gzip.Write($Raw, 0, $Raw.Length)
  $gzip.Close()
  return ,$buffer.ToArray()
}

function Get-Sha256Hex([byte[]]$Bytes) {
  $sha = [Security.Cryptography.SHA256]::Create()
  return (($sha.ComputeHash($Bytes) | ForEach-Object { $_.ToString('x2') }) -join '')
}

function Send-Part([string]$Json, [string]$Key) {
  $delays = @(0, 10, 60, 180)
  foreach ($delay in $delays) {
    if ($delay) { Start-Sleep -Seconds $delay }
    try {
      $client = New-Object Net.WebClient
      $client.Headers.Add('Content-Type', 'application/json')
      $client.Headers.Add('Authorization', 'Bearer ' + $Key)
      [void]$client.UploadString($Endpoint, 'POST', $Json)
      return
    } catch {
      $status = $null
      if ($_.Exception.InnerException -and $_.Exception.InnerException.Response) { $status = [int]$_.Exception.InnerException.Response.StatusCode }
      # 401/413/422 = salah konfigurasi/data: jangan diulang.
      if ($status -eq 401 -or $status -eq 413 -or $status -eq 422) { throw "Server menolak ($status): $($_.Exception.Message)" }
      Write-Log ("Gagal kirim, coba lagi: " + $_.Exception.Message)
    }
  }
  throw 'Gagal mengirim setelah 4 percobaan (cek internet).'
}

$work = Join-Path ([IO.Path]::GetTempPath()) ('tsync-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
try {
  Write-Log "Mulai sinkron $Branch"
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]3072 }   # TLS 1.2
  catch { Write-Log 'Peringatan: TLS 1.2 tidak tersedia di .NET ini; memakai bawaan.' }

  if ($Folder) {
    if (-not (Test-FolderBranch $Folder $Branch)) {
      throw ('Nama folder "{0}" bukan milik cabang {1}. Data dua toko tidak boleh tercampur.' -f (Split-Path -Leaf $Folder), $Branch)
    }
    Write-Log "Mode folder: $Folder"
    $raw = New-FolderPayload $Folder
  } else {
    $dump = New-Dump $work
    $raw = [IO.File]::ReadAllBytes($dump)
  }
  $gz = Compress-Bytes $raw
  $hash = Get-Sha256Hex $gz
  $b64 = [Convert]::ToBase64String($gz)
  $size = 800000
  $parts = [int][Math]::Ceiling($b64.Length / $size)
  if ($parts -lt 1 -or $parts -gt 64) { throw "Ukuran tidak wajar: $parts potongan" }
  $rand = -join ((1..6) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
  $batch = $Branch + '-' + (Get-Date -Format 'yyyyMMdd-HHmm') + '-' + $rand
  Write-Log ("Dump {0:N0} B -> gzip {1:N0} B, {2} potongan, batch {3}" -f $raw.Length, $gz.Length, $parts, $batch)
  if ($DryRun) { Write-Log 'DryRun: tidak mengirim.'; exit 0 }

  $key = Read-Secret 'sync'
  for ($i = 0; $i -lt $parts; $i++) {
    $len = [Math]::Min($size, $b64.Length - $i * $size)
    $chunk = $b64.Substring($i * $size, $len)
    $json = '{"batch":"' + $batch + '","branch":"' + $Branch + '","part":' + $i + ',"parts":' + $parts + ',"sha256":"' + $hash + '","data":"' + $chunk + '"}'
    Send-Part $json $key
  }
  Write-Log "Selesai: $parts potongan terkirim."
  exit 0
} catch {
  Write-Log ('GAGAL: ' + $_.Exception.Message)
  exit 1
} finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
