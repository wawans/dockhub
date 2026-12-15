SELECT 'CREATE DATABASE dockhub_test OWNER dockhub'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'dockhub_test')\gexec
