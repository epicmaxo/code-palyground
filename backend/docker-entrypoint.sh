#!/bin/sh
# docker-entrypoint.sh
#
# This script fixes the Docker socket permission issue at runtime.
# When the host mounts /var/run/docker.sock into the container, the socket's
# GID on the host may differ from any GID inside the container.
# We detect the socket's actual GID and re-assign our user to it.

set -e

if [ -S /var/run/docker.sock ]; then
    # Get GID of the Docker socket on the host
    DOCKER_SOCKET_GID=$(stat -c '%g' /var/run/docker.sock 2>/dev/null || echo "")

    if [ -n "$DOCKER_SOCKET_GID" ] && [ "$DOCKER_SOCKET_GID" != "0" ]; then
        # Check if a group with this GID already exists
        if ! getent group "$DOCKER_SOCKET_GID" > /dev/null 2>&1; then
            # Create a group with the correct GID
            addgroup -g "$DOCKER_SOCKET_GID" dockersock 2>/dev/null || true
        fi
        # Add appuser to that group
        GROUP_NAME=$(getent group "$DOCKER_SOCKET_GID" | cut -d: -f1)
        if [ -n "$GROUP_NAME" ]; then
            adduser appuser "$GROUP_NAME" 2>/dev/null || true
        fi
    else
        # Socket is owned by root — grant appuser access
        chmod 666 /var/run/docker.sock 2>/dev/null || true
    fi
fi

# Drop privileges and run as appuser
exec su-exec appuser "$@" 2>/dev/null || exec "$@"
