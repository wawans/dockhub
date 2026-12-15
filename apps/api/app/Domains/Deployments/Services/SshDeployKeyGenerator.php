<?php

declare(strict_types=1);

namespace App\Domains\Deployments\Services;

use Illuminate\Support\Str;
use RuntimeException;
use Symfony\Component\Process\Process;

/**
 * Generates real OpenSSH-formatted Ed25519 deploy keypairs via libsodium (primary)
 * or argument-array `ssh-keygen` fallback on hosts without ext-sodium.
 */
final class SshDeployKeyGenerator
{
    /**
     * @return array{public_key: string, private_key: string}
     */
    public function generate(string $label): array
    {
        $slug = Str::slug($label) ?: 'deploy';
        $comment = 'dockhub-'.substr($slug, 0, 32);

        if (! function_exists('sodium_crypto_sign_keypair')) {
            return $this->generateWithSshKeygen($comment);
        }

        $keypair = sodium_crypto_sign_keypair();
        $publicRaw = sodium_crypto_sign_publickey($keypair);
        $secretRaw = sodium_crypto_sign_secretkey($keypair);

        $algo = 'ssh-ed25519';
        $publicBlob = $this->packString($algo).$this->packString($publicRaw);
        $publicKey = sprintf('%s %s %s', $algo, base64_encode($publicBlob), $comment);

        $checkInt = random_bytes(4);
        $privateSection = $checkInt
            .$checkInt
            .$this->packString($algo)
            .$this->packString($publicRaw)
            .$this->packString($secretRaw)
            .$this->packString($comment);

        $padLen = (8 - (strlen($privateSection) % 8)) % 8;
        for ($i = 1; $i <= $padLen; $i++) {
            $privateSection .= chr($i);
        }

        $privateBlob = "openssh-key-v1\0"
            .$this->packString('none')
            .$this->packString('none')
            .$this->packString('')
            .pack('N', 1)
            .$this->packString($publicBlob)
            .$this->packString($privateSection);

        $privatePem = "-----BEGIN OPENSSH PRIVATE KEY-----\n"
            .chunk_split(base64_encode($privateBlob), 70, "\n")
            ."-----END OPENSSH PRIVATE KEY-----\n";

        return [
            'public_key' => $publicKey,
            'private_key' => $privatePem,
        ];
    }

    /**
     * @return array{public_key: string, private_key: string}
     */
    private function generateWithSshKeygen(string $comment): array
    {
        $dir = sys_get_temp_dir().'/dockhub-ssh-'.bin2hex(random_bytes(8));
        if (! @mkdir($dir, 0o700, true)) {
            throw new RuntimeException('Unable to create secure temporary directory for SSH key generation.');
        }

        $keyPath = $dir.'/id_ed25519';
        try {
            $process = new Process(['ssh-keygen', '-t', 'ed25519', '-N', '', '-C', $comment, '-f', $keyPath, '-q']);
            $process->setTimeout(10);
            $process->run();

            if (! $process->isSuccessful() || ! is_file($keyPath) || ! is_file($keyPath.'.pub')) {
                throw new RuntimeException('PHP sodium extension or ssh-keygen is required to generate SSH deploy keys.');
            }

            return [
                'public_key' => trim((string) file_get_contents($keyPath.'.pub')),
                'private_key' => (string) file_get_contents($keyPath),
            ];
        } finally {
            @unlink($keyPath);
            @unlink($keyPath.'.pub');
            @rmdir($dir);
        }
    }

    private function packString(string $bytes): string
    {
        return pack('N', strlen($bytes)).$bytes;
    }
}
