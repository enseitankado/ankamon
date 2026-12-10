# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Ankamon güvenlik sertifikası (Windows): katılımda Yerel Makine ▸ Güvenilen Kök deposuna eklenen Ankamon
# yerel CA'sı çıkarılır. ANKAMON_CA_THUMBPRINT (worker /data/tls/ca.crt'nin SHA-1 parmak izi) verilmişse yalnız o; verilemediyse
# konusu Ankamon yerel CA'sı olanlar (docker/rootfs/services/tls.sh: "O=Ankamon, CN=Ankamon Yerel CA (<sunucu>)").
$want = ("" + $env:ANKAMON_CA_THUMBPRINT).ToUpper()
$store = New-Object Security.Cryptography.X509Certificates.X509Store 'Root', 'LocalMachine'
$store.Open('ReadWrite')
$n = 0
foreach ($c in @($store.Certificates)) {
  $hit = if ($want) { $c.Thumbprint -eq $want } else { $c.Subject -like '*CN=Ankamon Yerel CA*' -and $c.Subject -like '*O=Ankamon*' }
  if ($hit) { $store.Remove($c); $n++ }
}
$store.Close()
if ($n) { "Ankamon sertifikası güvenilen kök sertifikalardan çıkarıldı." } else { 'Cihazda Ankamon sertifikası yok.' }
