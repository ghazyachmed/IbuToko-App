# Simpan rahasia terenkripsi (DPAPI) untuk akun Windows ini. Jalankan SEKALI.
#   PC kasir (dump):   setup-secrets.ps1            -> sandi MySQL sync_ro + SYNC_KEY
#   Lenovo (folder):   setup-secrets.ps1 -Names sync -> SYNC_KEY saja
param([string[]]$Names = @('mysql', 'sync'))
$Here = Split-Path -Parent $MyInvocation.MyCommand.Definition
$labels = @{ 'mysql' = 'Sandi MySQL user sync_ro'; 'sync' = 'SYNC_KEY (dari pemilik)' }
foreach ($name in $Names) {
  $pair = @($name, $labels[$name])
  $secure = Read-Host -AsSecureString -Prompt $pair[1]
  $secure | ConvertFrom-SecureString | Set-Content (Join-Path $Here ('secret-' + $pair[0] + '.txt'))
}
Write-Host 'Tersimpan terenkripsi. Hanya akun Windows ini yang bisa membukanya.'
