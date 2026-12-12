#!/usr/bin/env bash
# Ad-hoc sign every Mach-O file under the staged runtime folder (Python, llama-server and their libraries), libraries first.
# Arm64 code with no signature at all is killed by the kernel, and the release is unsigned (no Apple Developer ID), so each file gets the
# plainest signature there is: `codesign --force --sign -`. electron-builder then signs the app (identity "-") so its seal covers them.
# docs/plans/zero-setup-first-run.md section 7. Stops on the first file that cannot be signed or does not verify.
#   sign-runtime.sh <runtime-dir>
set -euo pipefail
RT="${1:?usage: sign-runtime.sh <runtime-dir>}"
[ -d "$RT" ] || { echo "no runtime folder at $RT" >&2; exit 1; }
[ "$(uname -s)" = "Darwin" ] || { echo "signing needs macOS" >&2; exit 1; }

LIBS=(); PROGRAMS=()
while IFS= read -r -d '' f; do   # regular files only: a link is signed through the file it points at
	case "$(file -b "$f")" in
		*Mach-O*) case "$f" in *.dylib|*.so|*.bundle) LIBS+=("$f") ;; *) PROGRAMS+=("$f") ;; esac ;;
	esac
done < <(find "$RT" -type f -print0 | sort -z)

N=$(( ${#LIBS[@]} + ${#PROGRAMS[@]} ))
[ "$N" -gt 0 ] || { echo "no Mach-O file under $RT: nothing to sign" >&2; exit 1; }
for f in ${LIBS[@]+"${LIBS[@]}"} ${PROGRAMS[@]+"${PROGRAMS[@]}"}; do
	echo "sign ${f#"$RT"/}"
	if ! out=$(codesign --force --sign - --timestamp=none "$f" 2>&1); then   # not a pipe: a pipe's status hides a failed codesign
		printf '%s\n' "$out" >&2
		echo "codesign failed on ${f#"$RT"/}" >&2; exit 1
	fi
	printf '%s\n' "$out" | grep -v "replacing existing signature" || true
done
for f in ${LIBS[@]+"${LIBS[@]}"} ${PROGRAMS[@]+"${PROGRAMS[@]}"}; do
	codesign --verify --strict "$f" || { echo "the signature on ${f#"$RT"/} does not verify" >&2; exit 1; }
done
echo "signed $N Mach-O file$([ "$N" = 1 ] || echo s) under runtime/ (ad-hoc), all verified"
