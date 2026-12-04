#!/bin/sh
# BASE-TASK CONTENT: the base task's .codesignal/setup.sh. It is not run from this repository.
#
# Downloads the release into agentflow/, adds the models (and the task's starting workflow, if
# any) from .codesignal/agentflow/, and serves the editor on port 3000.
#
# A task changes what the base task provides by shipping its own file at the same path:
#   .codesignal/agentflow/config.json            the models learners can pick (required)
#   .codesignal/agentflow/default-workflow.json  the starting canvas (optional)

WORKSPACE=/usercode/FILESYSTEM
APP_DIR="$WORKSPACE/agentflow"
SETTINGS_DIR="$WORKSPACE/.codesignal/agentflow"
READY_MARKER=/tmp/agentflow-release-ready
rm -f "$READY_MARKER"
mkdir -p "$APP_DIR" || exit 1
cd "$APP_DIR" || exit 1

# Production runs the latest release; staging runs the newest build.
RELEASE_URL="https://github.com/CodeSignal/learn_bespoke-agentflow/releases/latest/download/release.tar.gz"
if [ "${APP_ENVIRONMENT:-}" = "staging" ]; then
  RELEASE_URL="https://github.com/CodeSignal/learn_bespoke-agentflow/releases/download/prerelease/release.tar.gz"
fi

# Stop on a failed download or unpack rather than start whatever an earlier session left here.
if ! wget -q "$RELEASE_URL" -O release.tar.gz; then
  rm -f release.tar.gz
  echo "Cannot start AgentFlow: the release could not be downloaded from $RELEASE_URL" >&2
  exit 1
fi
if ! tar -xzf release.tar.gz; then
  rm -f release.tar.gz
  echo "Cannot start AgentFlow: the release could not be unpacked" >&2
  exit 1
fi
rm release.tar.gz

# The release ships no models: they come from the base task or the task, every session.
mkdir -p .config
if ! cp "$SETTINGS_DIR/config.json" .config/config.json; then
  echo "Cannot start AgentFlow: $SETTINGS_DIR/config.json is missing" >&2
  exit 1
fi
if [ -f "$SETTINGS_DIR/default-workflow.json" ]; then
  cp "$SETTINGS_DIR/default-workflow.json" .config/default-workflow.json
else
  rm -f .config/default-workflow.json
fi
touch "$READY_MARKER"

# The learner's canvas and runs live in agentflow/data/ and survive a return visit.
# Keep the server in the foreground; the platform does not expect this script to return.
export PORT=3000
export PROJECT_ROOT="$APP_DIR"
exec npm run start:prod
