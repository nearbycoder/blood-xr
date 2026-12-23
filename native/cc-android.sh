#!/bin/sh
# The NDK's clang, as BLOOD_CC. Blood 0.0.19 sometimes calls llvm.fshr.i64 without declaring it, and
# clang before version 19 (NDK r28) refuses that. So declare it first where it's missing.
for file in "$@"; do
  case $file in
    *.ll)
      if grep -q '@llvm\.fshr\.i64(' "$file" && ! grep -q '^declare i64 @llvm\.fshr\.i64' "$file"; then
        printf '\ndeclare i64 @llvm.fshr.i64(i64, i64, i64)\n' >> "$file"
      fi ;;
  esac
done
exec "$BXR_NDK_CLANG" "$@"
