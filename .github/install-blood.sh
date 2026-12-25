#!/bin/sh
# Installs the Blood toolchain named in workspace.blood into ~/.blood, the way https://blood-lang.org
# says to, with every downloaded byte checked against a hash written here. To move to another version,
# change workspace.blood and the four values below.
set -eu

version=0.0.22
# tools/install/install.sh at the commit tagged v0.0.22
commit=0d07ddcf89721ce27cff19f8a346029fc0f28937
installer=1ea6e84a721766502bac2cdcb22c96eb5157e161f321ef13d95f656d68ffc6cd
case "$(uname -sm)" in
  "Linux x86_64") host=linux-x86_64 archive=f2189452575967f00d754e8a9c67dc6a915f9d8e8110b65514dcf52547e20b7b ;;
  "Linux aarch64") host=linux-arm64 archive=2a40114ff137097ea3910351f8859762712af567d5d4387ccf92ed15071da468 ;;
  "Darwin arm64") host=macos-arm64 archive=c25990eff1787df0a1be04a66173f5f46c32d0c9c90766ec3b28a70d6f17d5c4 ;;
  *) echo "Blood has no toolchain for $(uname -sm)" >&2; exit 1 ;;
esac

grep -q "toolchain: \"$version\"" "$(dirname "$0")/../workspace.blood" || {
  echo "workspace.blood asks for another version than $version, which this script installs" >&2
  exit 1
}
root=${BLOOD_HOME:-$HOME/.blood}
if [ -x "$root/toolchains/v$version/blood" ]; then
  echo "Blood $version is already here"
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fetch() { curl -fsSL --proto '=https' --tlsv1.2 --retry 3 --max-time 600 -o "$work/$1" "$2"; }
sum() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
check() {
  [ "$(sum "$work/$1")" = "$2" ] || { echo "$1 is not the file it should be" >&2; exit 1; }
}

name=blood-$version-$host.tar.gz
fetch install.sh "https://raw.githubusercontent.com/anomalyco/blood/$commit/tools/install/install.sh"
check install.sh "$installer"
fetch "$name" "https://github.com/anomalyco/blood/releases/download/v$version/$name"
check "$name" "$archive"
echo "$archive  $name" > "$work/SHA256SUMS.txt"
sh "$work/install.sh" --version "$version" --root "$root" --archive "$work/$name" --checksums "$work/SHA256SUMS.txt"
