# Peluncur manual di Lenovo: pilih cabang + folder SALINAN database, lalu kirim
# ke Toko Santri. Tidak butuh user/sandi MySQL. Data muncul di app setelah
# diproses (jadwal 22.00 / 07.00 WIB bila secret Cloudflare terpasang di GitHub,
# tombol "Run workflow", atau dari Mac).
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Definition
. (Join-Path $Here 'config.ps1')

Write-Host ''
Write-Host '=== Kirim salinan ACOSYS ke Toko Santri ==='
$pick = Read-Host 'Cabang? ketik 1 = Gading, 2 = Palur'
$branch = @{ '1' = 'Gading'; '2' = 'Palur' }[$pick.Trim()]
if (-not $branch) { Write-Host 'Pilihan tidak dikenal.'; exit 1 }

# Hanya folder milik cabang yang dipilih (nama berisi "gad" / "palur"), terbaru dulu.
$pattern = @{ 'Gading' = 'gad'; 'Palur' = 'palur' }[$branch]
$folders = @(Get-ChildItem $DataDir | Where-Object { $_.PSIsContainer -and $_.Name.ToLower().Contains($pattern) -and (@('toko_santri_gading', 'santri_palur') -notcontains $_.Name.ToLower().Trim()) -and (Test-Path (Join-Path $_.FullName 'penjualan.MYD')) } |
  Sort-Object { (Get-Item (Join-Path $_.FullName 'penjualan.MYD')).LastWriteTime } -Descending | Select-Object -First 10)
if ($folders.Count -eq 0) { Write-Host "Tidak ada folder salinan $branch di $DataDir"; exit 1 }
Write-Host ("Folder salinan {0}:" -f $branch)
for ($i = 0; $i -lt $folders.Count; $i++) {
  $last = (Get-Item (Join-Path $folders[$i].FullName 'penjualan.MYD')).LastWriteTime.ToString('dd/MM/yyyy HH:mm')
  Write-Host ('  {0}. {1}   (data terakhir {2})' -f ($i + 1), $folders[$i].Name, $last)
}
$n = Read-Host 'Nomor folder SALINAN yang dikirim'
$index = 0
if (-not [int]::TryParse($n.Trim(), [ref]$index) -or $index -lt 1 -or $index -gt $folders.Count) { Write-Host 'Nomor tidak valid.'; exit 1 }
$chosen = $folders[$index - 1]
$ok = Read-Host ('Kirim "{0}" sebagai data {1}? (y/n)' -f $chosen.Name, $branch)
if ($ok.Trim().ToLower() -ne 'y') { Write-Host 'Dibatalkan.'; exit 0 }

& (Join-Path $Here 'acosys-sync.ps1') -Folder $chosen.FullName -Cabang $branch
exit $LASTEXITCODE
