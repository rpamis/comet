# Comet

<p align="center">
  <a hreflang="zh-CN" href="../../README-zh.md">简体中文</a> ·
  <a hreflang="en" href="../../README.md">English</a> ·
  <a hreflang="fr" href="README.fr.md">Français</a> ·
  <a hreflang="de" href="README.de.md">Deutsch</a> ·
  <a hreflang="hi" href="README.hi.md">हिन्दी</a> ·
  <a hreflang="id" href="README.id.md">Bahasa Indonesia</a> ·
  <a hreflang="it" href="README.it.md">Italiano</a> ·
  <a hreflang="ja" href="README.ja.md">日本語</a> ·
  <a hreflang="ko" href="README.ko.md">한국어</a> ·
  <a hreflang="pt-BR" href="README.pt-BR.md">Português (Brasil)</a> ·
  <a hreflang="es-419" href="README.es-419.md">Español (Latinoamérica)</a> ·
  <a hreflang="es-ES" href="README.es-ES.md">Español (España)</a>
</p>

Comet membantu agen coding mengubah persyaratan menjadi perubahan terverifikasi dan mengemas pekerjaan berulang sebagai keterampilan yang dapat digunakan kembali. Konfigurasi proyek, perubahan dokumen, dan bukti verifikasi memungkinkan Anda melanjutkan pekerjaan di seluruh sesi.

## Apa yang bisa Anda lakukan

- Gunakan Native ketika model dapat memilih cara menerapkan dan memverifikasi perubahan.
- Gunakan Classic bila Anda menginginkan tahapan desain, implementasi, dan verifikasi yang eksplisit.
- Gunakan Supervisor Change untuk mengoordinasikan tugas-tugas yang bergantung pada beberapa agen dan mengintegrasikan hasilnya.
- Gunakan `/comet-any` untuk mengubah alur kerja menjadi aplikasi keterampilan yang dapat digunakan kembali. Gunakan `comet eval` untuk mengevaluasi keterampilan pada tugas nyata.
- Buka Comet Dashboard untuk memeriksa perubahan dan bukti verifikasi, menyesuaikan setelan proyek, dan mengelola memori pribadi serta pengetahuan proyek.

## Instalasi

Anda memerlukan Node.js ≥22.16 (22.x) / ≥24, npm/npx, dan Git.

```bash
npm install -g @rpamis/comet
```

## Mulai cepat

Jalankan perintah ini dari proyek tempat Anda ingin menggunakan Comet.

```bash
cd your-project
comet init
```

Kemudian jalankan `/comet` di agen coding Anda. Penyiapan interaktif menyediakan Native, Classic, atau keduanya. Gunakan `comet init --workflow classic` untuk memilih Classic atau `comet init --workflow both` untuk memasang kedua entri alur kerja.

## Buka Dasbor

Jalankan perintah ini di proyek. Anda dapat memilih bahasa antarmuka di Pengaturan di bawah Penampilan.

```bash
comet dashboard
```

## Dokumentasi

- [Situs dokumentasi (Bahasa Inggris dan Cina Sederhana)](https://docs.comet.rpamis.com/en/quickstart)
- [Berkontribusi](../../CONTRIBUTING.md)
- [Laporkan masalah atau sarankan fitur di GitHub.](https://github.com/rpamis/comet/issues)

Comet tersedia pada [MIT](../../LICENSE).
