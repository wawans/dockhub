<?php

declare(strict_types=1);

return [
    'version' => (string) env('DOCKHUB_VERSION', '1.0.0-dev'),
    'github_repo' => (string) env('DOCKHUB_GITHUB_REPO', 'wawans/dockhub'),
    'hub_internal_url' => rtrim((string) env('DOCKHUB_HUB_INTERNAL_URL', 'http://hub:9444'), '/'),
    'hub_internal_secret' => trim((string) env('DOCKHUB_HUB_INTERNAL_SECRET', '')),
    'hub_mesh_addr' => (string) env('DOCKHUB_HUB_MESH_ADDR', env('CONTROL_PLANE_MESH_IP', '127.0.0.1').':9443'),
    'traefik_dir' => (string) env('DOCKHUB_TRAEFIK_DIR', ''),
    'acme_email' => (string) env('DOCKHUB_ACME_EMAIL', ''),
    'ca_cert_path' => (string) env('DOCKHUB_CA_CERT_PATH', ''),
    'ca_key_path' => (string) env('DOCKHUB_CA_KEY_PATH', ''),
    'downloads_dir' => (string) env('DOCKHUB_DOWNLOADS_DIR', ''),
    'internal_cidrs' => array_values(array_filter(array_map(
        'trim',
        explode(',', (string) env('DOCKHUB_INTERNAL_CIDRS', '')),
    ))),
];
