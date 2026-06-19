/**
 * image-manager.js
 *
 * Manages Docker image lifecycle:
 *  - Tracks which images are available locally (avoids redundant checks)
 *  - On-demand pull with real-time progress streamed to WebSocket
 *  - Background pre-warm of high-priority images on server startup
 *  - Uses dockerode (Docker Engine API) for reliable streaming
 *
 * Usage:
 *   const { ensureImage, warmImages } = require('./image-manager');
 *   await ensureImage('python:3.11-slim', ws);   // ws is a WebSocket, or null
 *   warmImages(1);                                // background pull priority-1 images
 */

'use strict';

const Docker = require('dockerode');
const { EventEmitter } = require('events');

// ─── Docker Client ─────────────────────────────────────────────────────────────
// Connects via the Docker socket. If Docker isn't running, operations will fail
// gracefully and report errors to the WebSocket.
let docker;
try {
  docker = new Docker({ socketPath: '/var/run/docker.sock' });
} catch (e) {
  // Windows fallback — Docker Desktop exposes a named pipe
  try {
    docker = new Docker({ socketPath: '\\\\.\\pipe\\docker_engine' });
  } catch (e2) {
    docker = new Docker(); // Default auto-detection
  }
}

// ─── State ──────────────────────────────────────────────────────────────────
// Set of image names we have already confirmed are locally available.
// Entries persist for the lifetime of the process — this is intentional
// since we never delete images during a run.
const localImageCache = new Set();

// Tracks in-progress pulls so we don't duplicate parallel pulls of the same image.
// Map<imageName, Promise<void>>
const activePulls = new Map();

// Event emitter so multiple callers waiting on the same image can subscribe.
const pullEvents = new EventEmitter();
pullEvents.setMaxListeners(200);

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Sends a styled message to a WebSocket client.
 * @param {import('ws').WebSocket|null} ws
 * @param {string} msg
 * @param {'info'|'warn'|'error'|'dim'} style
 */
function sendWs(ws, msg, style = 'info') {
  if (!ws || ws.readyState !== 1) return;
  const CODES = { info: '\x1b[36m', warn: '\x1b[33m', error: '\x1b[31m', dim: '\x1b[2m' };
  const RESET = '\x1b[0m';
  ws.send(`${CODES[style] || ''}${msg}${RESET}\r\n`);
}

/**
 * Check if an image exists locally using the Docker Engine API.
 * @param {string} image
 * @returns {Promise<boolean>}
 */
async function imageExistsLocally(image) {
  if (localImageCache.has(image)) return true;
  try {
    await docker.getImage(image).inspect();
    localImageCache.add(image);
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * Pull an image, streaming human-readable progress to the WebSocket.
 * Deduplicates concurrent pull requests for the same image.
 *
 * @param {string} image - Docker image name:tag
 * @param {import('ws').WebSocket|null} ws
 * @returns {Promise<void>}
 */
async function pullImage(image, ws) {
  // If a pull is already running for this image, wait for it instead
  if (activePulls.has(image)) {
    sendWs(ws, `[ImageManager] Waiting for ${image} pull already in progress...`, 'info');
    return activePulls.get(image);
  }

  sendWs(ws, `[ImageManager] Pulling ${image} for the first time. Please wait...`, 'warn');
  sendWs(ws, `[ImageManager] This is a one-time download. Subsequent runs will be instant.`, 'dim');

  const pullPromise = new Promise(async (resolve, reject) => {
    try {
      const stream = await docker.pull(image);

      // Track layer download progress
      const layerProgress = {};

      docker.modem.followProgress(
        stream,
        // onFinished
        (err) => {
          activePulls.delete(image);
          if (err) {
            sendWs(ws, `[ImageManager] ERROR: Failed to pull ${image}: ${err.message}`, 'error');
            reject(err);
          } else {
            localImageCache.add(image);
            sendWs(ws, `[ImageManager] ✓ ${image} ready.`, 'info');
            pullEvents.emit(`done:${image}`);
            resolve();
          }
        },
        // onProgress
        (event) => {
          if (!event) return;
          const { status, progressDetail, id } = event;

          // Aggregate layer info — don't spam the terminal with every byte
          if (id && progressDetail && progressDetail.total) {
            const pct = Math.round((progressDetail.current / progressDetail.total) * 100);
            if (!layerProgress[id] || layerProgress[id] !== pct) {
              layerProgress[id] = pct;
              // Only report every 10%
              if (pct % 10 === 0) {
                sendWs(ws, `  ${id.slice(0, 8)} ${status} ${pct}%`, 'dim');
              }
            }
          } else if (status && !id) {
            // Top-level status messages (e.g., "Pulling from library/python")
            sendWs(ws, `  ${status}`, 'dim');
          }
        }
      );
    } catch (err) {
      activePulls.delete(image);
      reject(err);
    }
  });

  activePulls.set(image, pullPromise);
  return pullPromise;
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Ensure a Docker image is available locally, pulling it if needed.
 * This is the primary function called before running any container.
 *
 * @param {string} image - Docker image name (e.g., "python:3.11-slim")
 * @param {import('ws').WebSocket|null} ws - WebSocket to stream pull progress to
 * @returns {Promise<void>}
 */
async function ensureImage(image, ws) {
  if (await imageExistsLocally(image)) return; // Fast path
  await pullImage(image, ws);
}

/**
 * Background pre-warm: pull images up to the given priority level.
 * Priority 1 = most common (python, node, gcc)
 * Priority 5 = rarely used (haskell, fortran, etc.)
 * Higher number = lower priority.
 *
 * Call this on server startup with no WebSocket (null) to silently pre-pull.
 *
 * @param {Object[]} languageConfigs - Array of {image, warmPriority} from LANGUAGE_CONFIG
 * @param {number} maxPriority - Only pull images with warmPriority <= maxPriority
 */
async function warmImages(languageConfigs, maxPriority = 2) {
  const toWarm = languageConfigs
    .filter(c => c.warmPriority != null && c.warmPriority <= maxPriority)
    .sort((a, b) => a.warmPriority - b.warmPriority);

  // Deduplicate by image name
  const seen = new Set();
  const unique = toWarm.filter(c => {
    if (seen.has(c.image)) return false;
    seen.add(c.image);
    return true;
  });

  if (unique.length === 0) return;

  console.log(`[ImageManager] Pre-warming ${unique.length} language images (priority <= ${maxPriority})...`);

  // Pull sequentially to avoid hammering the Docker daemon
  for (const config of unique) {
    try {
      const exists = await imageExistsLocally(config.image);
      if (!exists) {
        console.log(`[ImageManager] Pre-pulling ${config.image}...`);
        await pullImage(config.image, null);
        console.log(`[ImageManager] ✓ ${config.image} ready.`);
      } else {
        console.log(`[ImageManager] ✓ ${config.image} already local.`);
      }
    } catch (err) {
      console.warn(`[ImageManager] Warning: Could not pre-pull ${config.image}: ${err.message}`);
    }
  }

  console.log('[ImageManager] Pre-warm complete.');
}

/**
 * List all locally available Docker images.
 * Returns an array of { id, tags, size, created } objects.
 * @returns {Promise<Object[]>}
 */
async function listLocalImages() {
  try {
    const images = await docker.listImages();
    return images.map(img => ({
      id: img.Id.slice(7, 19),
      tags: img.RepoTags || [],
      sizeMB: Math.round(img.Size / 1024 / 1024),
      created: new Date(img.Created * 1000).toISOString(),
    }));
  } catch (err) {
    return [];
  }
}

/**
 * Check if Docker daemon is reachable.
 * @returns {Promise<boolean>}
 */
async function isDockerAvailable() {
  try {
    await docker.ping();
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * Remove a stopped/dead container by name (best-effort cleanup).
 * @param {string} containerName
 */
async function killContainer(containerName) {
  try {
    const container = docker.getContainer(containerName);
    await container.kill();
  } catch (e) {
    // Container may not exist or may have already exited — ignore
  }
  try {
    const container = docker.getContainer(containerName);
    await container.remove({ force: true });
  } catch (e) {
    // Ignore
  }
}

module.exports = {
  ensureImage,
  warmImages,
  listLocalImages,
  isDockerAvailable,
  killContainer,
  docker, // Expose docker client for advanced use
};
