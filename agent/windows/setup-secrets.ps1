# Simpan sandi MySQL sync_ro dan SYNC_KEY terenkripsi (DPAPI) untuk akun Windows ini.
# Jalankan SEKALI di PC kasir, dengan akun Windows yang sama dengan tugas terjadwal.
$Here = Split-Path -Parent $MyInvocation.MyCommand.Definition
foreach ($pair in @(@('mysql', 'Sandi MySQL user sync_ro'), @('sync', 'SYNC_KEY (dari pemilik)'))) {
  $secure = Read-Host -AsSecureString -Prompt $pair[1]
  $secure | ConvertFrom-SecureString | Set-Content (Join-Path $Here ('secret-' + $pair[0] + '.txt'))
}
Write-Host 'Tersimpan terenkripsi. Hanya akun Windows ini yang bisa membukanya.'
