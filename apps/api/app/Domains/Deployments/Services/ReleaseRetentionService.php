<?php

declare(strict_types=1);

namespace App\Domains\Deployments\Services;

use App\Domains\Deployments\Models\Deployment;
use App\Domains\Projects\Models\Application;

/**
 * Enforces per-application image retention (`max_retained_releases`), ALWAYS protecting
 * the currently active release and any operator-pinned releases from automatic pruning.
 */
final class ReleaseRetentionService
{
    /**
     * @return list<string> Image tags marked for pruning on the worker/registry
     */
    public function enforce(Application $application): array
    {
        $limit = max(1, min(10, $application->max_retained_releases));

        $unpruned = Deployment::query()
            ->where('target_type', 'application')
            ->where('target_id', $application->id)
            ->whereNull('pruned_at')
            ->orderByDesc('id')
            ->get();

        $keptUnpinned = 0;
        $prunedTags = [];

        foreach ($unpruned as $dep) {
            if ($dep->is_active || $dep->is_pinned) {
                continue;
            }

            if ($keptUnpinned < max(0, $limit - 1)) {
                $keptUnpinned++;

                continue;
            }

            $dep->forceFill(['pruned_at' => now()])->save();
            if ($dep->image_tag !== null && $dep->image_tag !== '') {
                $prunedTags[] = $dep->image_tag;
            }
        }

        return $prunedTags;
    }
}
