#!/usr/bin/env bash
# Create a release: bump version, tag, and let GitHub Actions build the artifacts.
#
#   ./scripts/release.sh 2.0.1
#
# Pushing a v* tag triggers .github/workflows/build.yml, which builds all four
# platform zips and attaches them to a GitHub Release.
set -euo pipefail

VERSION="${1:-}"
if [[ -z "$VERSION" ]]; then
    echo "usage: $0 <version>   e.g. $0 2.0.1" >&2
    exit 1
fi

if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "version must be like 2.0.1 (no leading v)" >&2
    exit 1
fi

cd "$(dirname "$(readlink -f "$0")")/.."

if [[ -n "$(git status --porcelain)" ]]; then
    echo "working tree is dirty; commit or stash first" >&2
    exit 1
fi

PROJECT="src/AmLobby/AmLobby.csproj"
FLAKE="flake.nix"

# Keep the csproj, the flake and the tag in sync.
sed -i.bak -E "s|<Version>[^<]+</Version>|<Version>${VERSION}</Version>|" "$PROJECT"
sed -i.bak -E "s|version = \"[0-9]+\.[0-9]+\.[0-9]+\";|version = \"${VERSION}\";|" "$FLAKE"
rm -f "$PROJECT.bak" "$FLAKE.bak"

git add "$PROJECT" "$FLAKE"
git commit -m "release: v${VERSION}"
git tag -a "v${VERSION}" -m "v${VERSION}"

echo
echo "tagged v${VERSION}. Push it to build the release:"
echo "  git push origin main --tags"
