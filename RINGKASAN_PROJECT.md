# 📋 Ringkasan Proyek CubeSH Server Minimalist

---

## 🎯 Latar Belakang

**CubeSH** adalah distribusi Linux server minimalis berbasis **Debian 12 (Bookworm)** yang dibangun menggunakan **live-build**. Distro ini dirancang khusus untuk kebutuhan **self-hosting website** pada perangkat hardware dengan spesifikasi sangat minimal.

### 📊 Spesifikasi Hardware Target

| Kategori | Minimum | Disarankan |
|---|---|---|
| **CPU** | 1 Core | 2 Core |
| **RAM** | 1 GB | 2 GB |
| **Storage** | 10 GB | 20 GB |

> **Tujuan:** Memungkinkan pengguna menjalankan web server (Nginx, MariaDB, Node.js/PHP) pada VPS/VM murah atau perangkat lama (seperti thin client dan PC bekas) dengan performa yang masih layak.

---

## 🏗️ Arsitektur & Teknologi

| Komponen | Detail |
|---|---|
| **Base OS** | Debian 12 (Bookworm) |
| **Build Tool** | `live-build` |
| **Arsitektur** | amd64 |
| **Init System** | systemd |
| **Bootloader** | GRUB (BIOS) |
| **Kernel** | linux-image-amd64 |
| **Filesystem** | ext4 (default), support LUKS/cryptsetup |

---

## 📦 Paket Utama (Package Lists)

### 1. `live.list.chroot` — Sistem Live & Installer
```
live-boot, live-config, live-config-systemd
systemd-sysv
linux-image-amd64
grub-efi-amd64, grub-efi-amd64-bin, grub-pc-bin, grub-common
initramfs-tools
rsync, parted, fdisk, e2fsprogs, util-linux
iproute2, isc-dhcp-client
openssh-server, curl, sudo, zstd, whiptail
dosfstools
```

### 2. `utility-package.list.chroot` — Web Stack & Development
```
build-essential, python3, npm, composer, nodejs
nginx, openssl, certbot
mariadb-server, mariadb-client
make, dbus
```

> **Catatan:** Stack web lengkap (LEMP + Node.js + PHP/Composer) sudah *pre-installed* agar siap pakai untuk self-hosting.

---

## ⚙️ Konfigurasi Kustom (includes.chroot)

| Path | Fungsi |
|---|---|
| `/etc/os-release` | Branding CubeSH 1.0 (ID=cubesh, BASE=Debian Trixie) |
| `/etc/hostname` | Hostname default: `cubesh` |
| `/etc/hosts` | Konfigurasi localhost standar |
| `/etc/default/grub` | Konfigurasi GRUB (timeout, cmdline, dll) |
| `/etc/update-motd.d/00-header` | Pesan selamat datang custom |
| `/etc/motd` | Message of the day |
| `/usr/local/bin/cubesh-setup` | **Skrip installer otomatis ke disk** (interaktif via whiptail) |
| `/usr/nodes/` | Aplikasi panel manajemen web berbasis Node.js (Fastify/Express-like) |

---

## 🪝 Hooks Kustom

### Live Hooks (`config/hooks/live/`)
- `00-live-user.chroot` — Membuat user `liveuser` dengan sudo NOPASSWD, grup sudo/adm/cdrom/plugdev/netdev

### Normal Hooks (symlink ke live-build bawaan)
- `1000-create-mtab-symlink`
- `1010-enable-cryptsetup`
- `1020-create-locales-files`
- `5000-update-apt-file-cache`
- `5010-update-apt-xapian-index`
- `5020-update-glx-alternative`
- `5030-update-plocate-database`

---

## 💿 Fitur Utama

### 1. **Live Boot + Installer Otomatis**
- Boot ke mode live (RAM) dengan user `liveuser` (no password)
- Skrip `cubesh-setup` memandu partisi, format, mount, rsync system, install GRUB, set root password, create user

### 2. **Siap Self-Hosting Web**
- **Nginx** — Reverse proxy & static file server
- **MariaDB** — Database relasional
- **Node.js + npm** — Runtime JS untuk aplikasi modern
- **PHP + Composer** — Support Laravel/WordPress/dll
- **Certbot** — SSL otomatis Let's Encrypt (dikelola terpusat, lihat catatan bawah)

### 3. **Panel Manajemen Web (Node.js)**
Lokasi: `/usr/nodes/`
- REST API untuk manajemen website, SSL, database, user
- Frontend: HTML + Tailwind CSS (Vercel-style UI)
- Auth: JWT + bcrypt
- Database: JSON file-based (`/usr/nodes/storage/`)
- Service management via systemd (nginx, mariadb, certbot, panel sendiri)

### 4. **Keamanan & Kebijakan Layanan**
> **PENTING:** Layanan **Nginx** dan **Certbot/Let's Encrypt** dikelola **eksklusif oleh dosen/pembicara** (bukan peserta/mahasiswa) untuk:
> - Mencegah konflik port 80/443
> - Menjaga stabilitas server produksi
> - Menghindari kebocoran sertifikat SSL
> - Peserta **dilarang** restart/reload/stop/modifikasi config di `/etc/nginx/` & `/etc/letsencrypt/`

---

## 🚀 Alur Build

```bash
# 1. Persiapan lingkungan (Debian/Ubuntu host)
sudo apt install live-build debootstrap

# 2. Jalankan build
cd /isos/projek/openbox
sudo ./auto/config      # Konfigurasi live-build
sudo lb build           # Build ISO (butuh root & internet)

# 3. Output
# openbox-image-amd64.hybrid.iso  → bisa dd ke USB / boot di VM
```

---

## 📁 Struktur Direktori Proyek

```
openbox/
├── auto/
│   └── config              # Script konfigurasi live-build
├── config/
│   ├── bootstrap           # Opsi bootstrap stage
│   ├── common              # Opsi common stage
│   ├── source              # Opsi source stage
│   ├── package-lists/      # Daftar paket .list.chroot
│   │   ├── live.list.chroot
│   │   └── utility-package.list.chroot
│   ├── hooks/
│   │   ├── live/           # Hooks chroot live (custom user)
│   │   └── normal/         # Hooks normal (symlink bawaan)
│   └── includes.chroot/    # File overlay ke rootfs
│       ├── etc/            # Config sistem (os-release, grub, motd, dll)
│       └── usr/
│           ├── local/bin/cubesh-setup
│           └── nodes/      # Panel web Node.js
├── pengelolaan-services.md # Kebijakan manajemen Nginx/Certbot
├── rnd-self-hosted-web-panel.md  # R&D panel web (spesifikasi lengkap)
├── selfhosted-panel-prompt.md    # Prompt AI untuk generate panel
└── README.md               # Dokumentasi utama
```

---

## 👥 Tim Pengembang

| No | Nama | NPM |
|---|---|---|
| 1 | Lutfi Fitriani | 257006111011 |
| 2 | Rafi Ahfa Fauzan | 257006111014 |
| 3 | Fauzi Awaludin Kamal | 257006111027 |
| 4 | Rangga Rachman Syach | 257006111050 |
| 5 | Azkia Nurul Pauziah | 257006111056 |
| 6 | Fazlee Khayru Aozora | 257006111066 |

**Institusi:** Teknik Informatika, Universitas Siliwangi

---

## 📌 Catatan Penting

1. **Build butuh akses root** dan koneksi internet (download paket Debian)
2. **ISO hybrid** → bisa di-*flash* ke USB (`dd if=iso of=/dev/sdX`) atau boot di VirtualBox/QEMU
3. **Installer `cubesh-setup`** bersifat **destructif** — akan memformat disk target
4. **Panel web** masih dalam tahap R&D (lihat `rnd-self-hosted-web-panel.md` untuk roadmap sprint)
5. **Manajemen Nginx/Certbot** dikecualikan dari tanggung jawab pengguna akhir demi keamanan shared hosting

---

## 🔗 Referensi Internal

- `README.md` — Panduan build & prerequisites lengkap
- `pengelolaan-services.md` — Kebijakan layanan inti (Nginx, Certbot)
- `rnd-self-hosted-web-panel.md` — Spesifikasi teknis panel (8 sprint, stack Fastify/Laravel)
- `selfhosted-panel-prompt.md` — Prompt siap pakai untuk generate kode panel via AI

---

*Dokumen ini disusun otomatis berdasarkan analisis isi repositori pada 2026-12-02.*
