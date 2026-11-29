# Salin menjadi config.ps1 lalu sesuaikan untuk PC kasir ini.
$Branch    = 'Gading'                     # 'Gading' atau 'Palur'
$Database  = 'toko_santri_gading'         # nama database ACOSYS di PC ini
$MysqlBin  = 'C:\Program Files (x86)\MySQL\MySQL Server 4.1\bin'
$MysqlUser = 'sync_ro'                    # user MySQL khusus-baca (lihat PASANG.md)
$Endpoint  = 'https://ibu.urbacorp.biz.id/api/sync/upload'

# --- Khusus Lenovo (mode folder, manual) ---
$DataDir   = 'E:\data_acosys'             # tempat folder salinan database
