import { workerData } from 'node:worker_threads';
import { configureL10n } from '../core/l10n';

configureL10n((workerData as { l10n?: Parameters<typeof configureL10n>[0] } | null)?.l10n);
