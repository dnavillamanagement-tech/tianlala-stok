# Stok Tianlala

Aplikasi pencatatan stok harian untuk outlet Tianlala (Bung Karno). Dipakai staf lewat HP, tanpa login, dan menghasilkan data stok serta nilai rupiah berbasis **FIFO** untuk laporan keuangan bulanan.

| Bagian | Teknologi | Lokasi |
|---|---|---|
| Tampilan staf | HTML/CSS/JS statis, tanpa build | repositori ini (GitHub Pages gratis) |
| Logika dan API | Google Apps Script | `apps-script/Code.gs` |
| Database | Google Sheet (satu file) | milik Anda, tidak disimpan di repositori |

```
HP staf  ──(GitHub Pages)──►  index.html + js/app.js
                                   │  fetch (teks JSON)
                                   ▼
                         Apps Script Web App  (/exec)
                                   │  baca/tulis
                                   ▼
                         Google Sheet "TIANLALA_STOK_DB"
```

## Cara kerja singkat

- **Terima**: akunting mengisi SO dan harga di tab `SO_Pusat` lebih dulu. Staf hanya memilih nomor SO, melihat daftar barangnya, dan mengisi jumlah karton yang benar-benar datang. Harga SO otomatis menempel pada barang (lapisan FIFO). Staf tidak pernah melihat harga.
- **Out gudang**: gudang dihitung per karton (CTN). Karton yang keluar otomatis menjadi unit terbuka di dapur, dengan tanggal dan harga lapisan FIFO yang sama.
- **Pakai**: catatan harian unit yang habis dipakai, termasuk yang tumpah atau terbuang. Kantong yang masih terbuka tidak dicatat, dihitung saat opname.
- **Opname (Minggu)**: kepala toko menghitung dapur dan gudang. Dapur: selisih sampai 1 unit per barang dianggap wajar, di atasnya wajib alasan. Gudang: setiap selisih wajib alasan. Persetujuan meminta kode kepala toko dan hanya menambah baris penyesuaian, tidak menimpa data.
- Semua kejadian masuk ke tab `Pergerakan` (buku besar tambah-saja) dengan kolom **Efek nilai stok (Rp)**. Tab `Rekap_Bulanan` menghitung persediaan awal, pembelian, pemakaian, selisih, persediaan akhir, dan **HPP bahan** untuk bulan yang dipilih.

## Pasang dari nol (sekitar 15 menit)

Bagian ini harus Anda kerjakan sendiri karena memakai akun Google dan GitHub Anda.

### 1. Pasang backend di Google Sheet

1. Buka Sheet database, lalu **Ekstensi → Apps Script**.
2. Hapus isi `Code.gs` bawaan, tempel seluruh isi `apps-script/Code.gs` dari repositori ini.
3. Klik ikon roda gigi **Setelan proyek**, centang **Tampilkan file manifes "appsscript.json"**. Buka `appsscript.json` dan ganti isinya dengan isi `apps-script/appsscript.json`.
4. Pilih fungsi `onOpen` lalu **Jalankan**. Setujui izin akses (Google akan memberi peringatan "aplikasi belum diverifikasi", pilih **Lanjutan → Buka proyek**, ini skrip milik Anda sendiri).
5. **Terapkan → Deployment baru → jenis: Aplikasi web**:
   - Jalankan sebagai: **Saya**
   - Yang memiliki akses: **Siapa saja**
6. Salin **URL aplikasi web** (berakhiran `/exec`).

> Setiap kali `Code.gs` diubah, buat **versi baru** lewat Terapkan → Kelola deployment → Edit → Versi baru. URL tetap sama.

### 2. Hubungkan tampilan ke backend

Edit `js/config.js`, isi satu baris:

```js
window.APP_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/XXXXXXXX/exec'
};
```

Commit perubahan itu ke cabang `main`.

### 3. Aktifkan GitHub Pages (gratis)

GitHub Pages gratis hanya untuk repositori **publik**. Repositori ini tidak memuat harga, ID Sheet, atau kode, jadi aman dipublikasikan.

1. Repositori → **Settings → General → Danger Zone → Change visibility → Public**.
2. **Settings → Pages → Build and deployment**: Source **Deploy from a branch**, Branch **main**, folder **/ (root)**, Save.
3. Tunggu 1 sampai 2 menit. Alamat aplikasi: `https://<akun>.github.io/tianlala-stok/`.
4. Di HP staf: buka alamat itu, lalu **Tambahkan ke layar utama** supaya terbuka seperti aplikasi.

Perubahan file di GitHub butuh sampai 10 menit untuk sampai ke HP staf (cache GitHub Pages).

### 4. Isi data awal di Sheet (sekali)

1. Tab **Staf**: ganti "Staf 1" sampai "Staf 4" dengan nama staf sebenarnya. Hanya nama yang Aktif = Ya yang muncul di pilihan nama.
2. Tab **Config**:
   - `KODE_KEPALA`: **ganti kode awal** dengan kode rahasia kepala toko.
   - `APP_KEY` (disarankan): isi kode tim, misalnya 6 karakter. Staf memasukkannya sekali di HP masing-masing. Ini mencegah orang luar yang menemukan alamat API ikut menulis data.
   - `TOLERANSI_UNIT`: batas selisih wajar dapur (sekarang 1).
3. Tab **Master_Bahan**: periksa isi per unit dan per karton tiap barang. Ukuran drum sirup memakai perkiraan berat jenis 1,3 g/ml, **cocokkan dengan kemasan sebenarnya**.
4. Tab **Saldo_Awal**: isi stok gudang (karton utuh), stok dapur (unit terbuka), dan harga per karton untuk setiap barang pada hari mulai. Lalu menu **Stok Tianlala → Proses Saldo Awal** (hanya sekali). Setelah itu tab ini tidak dipakai lagi.
5. Tab **SO_Pusat**: untuk setiap SO dari pusat, isi No. SO, tanggal, SKU, qty (karton), dan **harga per karton**. Disarankan nomor ditulis dengan awalan, misalnya `SO-1214`, supaya Sheet tidak mengubahnya menjadi angka. Barang yang harganya kosong tidak bisa diterima staf.
6. Tab **Rekap_Bulanan**: ubah sel `B2` ke tanggal awal bulan yang ingin dilaporkan.

Menu **Stok Tianlala → Cek konsistensi stok** memastikan nilai lapisan FIFO sama dengan jumlah efek di buku besar. Hasilnya harus cocok. Baris "Selisih pengecekan" di `Rekap_Bulanan` juga harus 0.

## Menduplikasi untuk outlet atau merek lain

Kodenya tidak berisi apa pun yang khusus Tianlala. Nama outlet, daftar barang, staf, dan kode semuanya ada di Sheet, jadi satu outlet baru = satu Sheet baru + satu repositori baru.

**Sheet**
1. Buka Sheet, **File → Buat salinan**. Skrip Apps Script ikut tersalin.
2. Di salinan: **Ekstensi → Apps Script**, jalankan `onOpen` (beri izin), lalu **Terapkan → Deployment baru → Aplikasi web** (Jalankan sebagai Saya, akses Siapa saja). Catat URL `/exec` yang baru. URL lama tidak berlaku untuk salinan.
3. Kosongkan data transaksi di salinan: baris 2 ke bawah di `Penerimaan`, `Layer_FIFO`, `Pergerakan`, `Opname`; kolom A sampai F di `SO_Pusat`; kolom C sampai F dan H di `Saldo_Awal`. **Jangan hapus kolom bertanda "(otomatis)"**, itu rumus.
4. Ganti isi `Master_Bahan` dengan daftar barang merek baru, samakan kolom SKU di `Saldo_Awal` kolom A, lalu isi `Config` (NAMA_OUTLET, KODE_KEPALA, APP_KEY) dan `Staf`.

**Repositori**
1. Di repositori ini: **Settings → centang "Template repository"**. Fork tidak bisa dipakai karena repositori tujuan berada di akun yang sama.
2. Tombol hijau **Use this template → Create a new repository** (nama misalnya `mixue-stok`, Public).
3. Di repositori baru, edit `js/config.js` (isi `API_URL` yang baru), ubah nama di `index.html` (`<title>`), `manifest.webmanifest` (`name`, `short_name`), logo dan ikon (`logo-mark.png` di pojok aplikasi, `favicon.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`), serta warna merek di bagian atas `css/app.css` (`--brand`, `--accent`). Aktifkan Pages seperti biasa.

Dua aplikasi dari akun GitHub yang sama boleh dibuka di satu HP: pilihan nama, draf, dan antrean kiriman disimpan terpisah per `API_URL`, jadi tidak saling menimpa dan data satu outlet tidak mungkin terkirim ke Sheet outlet lain.

Perbaikan kode di satu repositori tidak otomatis sampai ke salinannya. Terapkan di setiap salinan (untuk `Code.gs`, tempel ulang lalu buat versi deployment baru).

## Melacak kiriman yang gagal

Setiap kiriman dari aplikasi (Terima, Out gudang, Pakai, Opname) dicatat server di tab **Log_API**: waktu, staf, jumlah baris, hasil (OK atau DITOLAK), pesan yang muncul di HP, dan detail error bila server gagal. Kode tim dan kode kepala toko tidak pernah dicatat. Bila staf melapor "data tidak masuk", lihat tab ini dulu:

- **Tidak ada baris pada jam itu**: kiriman tidak sampai ke server (sinyal, atau belum menekan Setujui/Simpan).
- **DITOLAK**: kolom "Pesan ke aplikasi" menjelaskan alasannya (kode salah, karton tidak utuh, dan sebagainya).
- **DITOLAK (ERR)**: error di server, kolom terakhir berisi detail untuk perbaikan.

## Aturan yang perlu diingat

- Jangan menghapus atau mengubah baris di `Pergerakan`, `Layer_FIFO`, `Penerimaan`, `Opname`. Koreksi dilakukan lewat opname.
- Jangan menyisipkan kolom di tab-tab tersebut. Skrip membaca kolom menurut urutan.
- Pesan "Harga SO belum diisi akunting" di layar Terima berarti akunting belum mengisi harga di `SO_Pusat`.
- Opname perlu sambungan internet. Terima, Out gudang, dan Pakai tetap bisa dicatat tanpa sinyal: data disimpan di HP dan dikirim otomatis saat sinyal kembali (tanda "kiriman menunggu sinyal" di atas layar).

## Keamanan

- Sheet boleh terbuka untuk internal, tetapi **alamat API ini publik** karena diakses dari browser. Karena itu: pasang `APP_KEY`, ganti `KODE_KEPALA`, dan jangan membagikan alamat aplikasi di luar tim.
- Harga tidak pernah dikirim ke aplikasi staf. Hanya server yang menghitung nilai.
- Kode kepala toko dicek di server dan tidak disimpan di HP. Ada pembatasan percobaan salah (8 kali dalam 10 menit).
- Server memeriksa ulang semua aturan opname, jadi layar yang diubah-ubah tidak bisa melewati batas toleransi.
- Satu kiriman tidak pernah tercatat dua kali, walau sinyal putus tepat sesudah server menerima.

## Mengembangkan dan menguji

Tidak ada langkah build. Pengujian memakai Node (tanpa paket tambahan) dan Sheet tiruan yang menjalankan `Code.gs` apa adanya:

```
npm test                                   # 35 uji backend + 10 uji fungsi tampilan
NODE_PATH=<lokasi playwright> npm run e2e  # 20 uji browser (butuh Playwright)
npm run dev                                # server lokal dengan API tiruan
```

Struktur:

```
index.html, css/, js/       tampilan staf (js/config.js hanya berisi API_URL)
sw.js, manifest.webmanifest agar bisa dibuka tanpa sinyal dan dipasang di layar utama
apps-script/Code.gs         API dan aturan stok (FIFO, SO, opname)
tests/                      uji backend, uji tampilan, Sheet tiruan
```

## Batasan yang diketahui

- Perbandingan dengan penjualan di POS Runchise (pemakaian teoritis menurut resep melawan pemakaian tercatat) belum dibuat.
- Penghitungan akhir bulan memakai opname hari Minggu terakhir. Belum ada opname khusus tanggal terakhir bulan.
- Satu outlet per Sheet. Untuk outlet kedua, salin Sheet dan deploy Apps Script baru.
