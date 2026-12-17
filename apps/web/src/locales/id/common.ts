export const id = {
  app: {
    name: 'Dockhub',
    workspace: 'Workspace Utama',
    searchPlaceholder: 'Cari node, aplikasi, stack...',
    updateAvailable: '{{version}} tersedia',
    mockBanner: 'Mode Pratinjau — berjalan dengan data contoh',
  },
  nav: {
    groups: {
      overview: 'Ringkasan',
      workloads: 'Workload',
      infrastructure: 'Infrastruktur',
      operations: 'Operasional',
      settings: 'Pengaturan',
    },
    dashboard: 'Dashboard',
    projects: 'Proyek',
    deployments: 'Deployment',
    templates: 'Templates',
    nodes: 'Server (Nodes)',
    containers: 'Container',
    volumes: 'Volume',
    networks: 'Jaringan',
    images: 'Image',
    ingress: 'Domains',
    registries: 'Registry',
    backups: 'Backup',
    scheduler: 'Scheduler',
    monitoring: 'Monitoring',
    settings: 'Pengaturan',
    profile: 'Profil & Token API',
  },
  actions: {
    addServer: 'Tambah Server',
    newProject: 'Proyek Baru',
    deployNow: 'Deploy Rilis',
    backupNow: 'Backup Sekarang',
    restore: 'Restore',
    download: 'Unduh',
    adopt: 'Adopsi',
    resize: 'Ubah CPU/RAM',
    prune: 'Bersihkan Unused',
    rollback: 'Rollback',
    cancel: 'Batal',
    confirm: 'Konfirmasi',
    save: 'Simpan Perubahan',
    testConnection: 'Tes Koneksi',
    sendTestEmail: 'Kirim Email Tes',
    runNow: 'Jalankan Sekarang',
    checkUpdates: 'Cek Pembaruan',
    updateNow: 'Update ke {{version}}',
    viewLogs: 'Lihat Log',
    openTerminal: 'Terminal',
    retry: 'Coba Lagi',
  },
  theme: {
    light: 'Terang',
    dark: 'Gelap',
    system: 'Sistem',
  },
  pages: {
    dashboard: {
      title: 'Ringkasan Cluster',
      subtitle: 'Kesehatan real-time seluruh server terhubung, workload, dan domain Anda.',
    },
    projects: {
      title: 'Proyek & Environment',
      subtitle: 'Kanvas infrastruktur visual, aplikasi, stack Compose, dan koneksi lintas-server.',
    },
    deployments: {
      title: 'Riwayat Deployment',
      subtitle:
        'Pipeline build lintas server, rollout zero-downtime, pin rilis, dan rollback instan.',
    },
    templates: {
      title: 'Templates (soon)',
      subtitle: 'Template stack Docker Compose open-source sekali klik.',
    },
    nodes: {
      title: 'Server Pool & Nodes',
      subtitle: 'Kelola server runtime dan build via Tailscale, Headscale, atau WireGuard Custom.',
    },
    containers: {
      title: 'Container',
      subtitle:
        'Inspeksi workload, adopsi container lama, dan ubah limit CPU/RAM langsung tanpa restart.',
    },
    volumes: {
      title: 'Volume Docker',
      subtitle: 'Pantau ukuran penyimpanan persisten, volume tidak terpakai, dan cakupan backup.',
    },
    networks: {
      title: 'Jaringan Docker',
      subtitle: 'Kelola jaringan privat terisolasi dan container yang terhubung di seluruh server.',
    },
    images: {
      title: 'Container Images',
      subtitle:
        'Inspeksi image container di seluruh server, pull tag baru, dan bersihkan ruang disk tidak terpakai.',
    },
    ingress: {
      title: 'Domains',
      subtitle: 'Kelola domain kustom, SSL wildcard otomatis, dan aturan routing trafik.',
    },
    registries: {
      title: 'Container Registry',
      subtitle:
        'Registry eksternal dan Zot privat yang berjalan di server worker atau builder Anda.',
    },
    backups: {
      title: 'Backup',
      subtitle: 'Backup database dan volume terjadwal ke penyimpanan S3.',
    },
    scheduler: {
      title: 'Scheduler & Monitor Antrean',
      subtitle: 'Cron job aplikasi dan tugas sistem latar belakang.',
    },
    monitoring: {
      title: 'Monitoring',
      subtitle: 'Metrik server & container, aturan alert, dan log audit workspace.',
    },
    settings: {
      title: 'Pengaturan Sistem & Workspace',
      subtitle:
        'Pembaruan sistem, paket resource, koneksi Git, SMTP, SSO/OIDC, pengguna, dan peran.',
    },
  },
  nodes: {
    controlPlaneBadge: 'Control plane',
    multiNodeBuilderBanner: {
      title: 'Pindahkan build dari control plane',
      description:
        'Anda kini memiliki beberapa server terhubung, dan {{name}} masih mengaktifkan peran Build Server. Pindahkan proses build ke worker atau build server khusus agar control plane tetap responsif.',
      action: 'Buka pengaturan server',
    },
    loopbackMeshRequired: {
      title: 'Aktifkan jaringan mesh privat terlebih dahulu',
      description:
        'Server ini terpasang dalam mode standalone ({{addr}}). Server jarak jauh belum dapat terhubung sebelum Anda mengikat control plane ke IP mesh privat (Tailscale, Headscale, atau WireGuard).',
      commandLabel: 'Jalankan perintah ini di server control plane Anda',
      note: 'Server lokal Anda akan tetap berjalan tanpa mendaftar ulang. Muat ulang status setelah perintah selesai untuk menambahkan server jarak jauh.',
      refresh: 'Muat ulang status',
    },
  },
  containers: {
    systemBadge: 'Control plane',
    showSystem: 'Tampilkan sistem',
    protectedNotice: 'Layanan control plane dilindungi — kelola melalui CLI di host.',
  },
  settings: {
    general: {
      timezoneLabel: 'Zona Waktu Default',
      timezonePlaceholder: 'Pilih zona waktu...',
      timezoneSearchPlaceholder: 'Cari zona waktu atau offset UTC...',
      timezoneEmpty: 'Zona waktu tidak ditemukan.',
    },
  },
  apps: {
    healthCheck: {
      title: 'Pemeriksaan Kesehatan',
      description:
        'Pastikan container baru siap sebelum trafik dialihkan. Isi path HTTP (wajib 2xx/3xx) atau kosongkan untuk memeriksa kesiapan koneksi port aplikasi.',
      pathLabel: 'Path Pemeriksaan Kesehatan',
      pathPlaceholder: 'Kosongkan untuk cek port (mis. /health)',
      pathHint:
        'Kosongkan untuk memeriksa koneksi port aplikasi, atau isi path HTTP (mis. /health atau /up).',
      intervalLabel: 'Interval (detik)',
      timeoutLabel: 'Batas Waktu (detik)',
      retriesLabel: 'Percobaan Ulang',
      pathMeta: 'Cek HTTP: {{path}}',
      tcpPortMeta: 'Cek koneksi port (TCP)',
    },
  },
} as const;
