#!/usr/bin/env bash
# Makes a history file the only commit of the `repo-city` branch on origin:
#   publish.sh <history-file>
# It works on git objects alone, so the clone's files, index, and branches stay as they are.
set -euo pipefail

# Some of git's messages are matched below.
export LC_ALL=C

readonly BRANCH=repo-city
readonly REF=refs/heads/$BRANCH
readonly FILE=history.json.gz
# What `git ls-tree` prints for a commit that holds this file and nothing else.
readonly ONLY_HISTORY=$'^100(644|755) blob [0-9a-f]+\thistory\\.json\\.gz$'

export GIT_AUTHOR_NAME='github-actions[bot]'
export GIT_AUTHOR_EMAIL='41898282+github-actions[bot]@users.noreply.github.com'
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME
export GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL

# fail <message> [exit code]
fail() {
  printf 'repo-city: %s\n' "$1" >&2
  exit "${2:-1}"
}

# Prints what git said, without any URL, since one can hold a token.
print_reason() {
  printf '%s\n' "$1" | sed -E 's#[[:alnum:]+.-]+://[^[:space:]]*#<url>#g' >&2
}

if [ $# -ne 1 ] || [ ! -f "$1" ] || [ ! -s "$1" ]; then
  fail 'Give it one history file: publish.sh <history-file>' 2
fi
readonly history=$1

if [ "$(git symbolic-ref --quiet HEAD || true)" = "$REF" ]; then
  fail "The $BRANCH branch is checked out, and publishing would replace it. Switch to the branch whose history you want to show."
fi

# By URL rather than by name, so that git does not update the clone's remote-tracking branches.
url=$(git remote get-url --push origin 2>/dev/null) ||
  fail 'There is no origin remote here. Run this in a clone of your repo. In GitHub Actions, run actions/checkout first.' $?

listing=$(git ls-remote -- "$url" "$REF" 2>&1) || {
  status=$?
  print_reason "$listing"
  fail 'The origin remote could not be read. In GitHub Actions, leave "persist-credentials" on in actions/checkout.' $status
}
tip=
while IFS=$'\t' read -r hash ref; do
  if [ "$ref" = "$REF" ]; then tip=$hash; fi
done <<<"$listing"

# Never replace a branch that someone else made and only happens to have this name.
if [ -n "$tip" ]; then
  if ! git cat-file -e "$tip" 2>/dev/null; then
    reason=$(git fetch --no-tags --no-write-fetch-head --no-recurse-submodules -- "$url" "$REF" 2>&1) || {
      status=$?
      print_reason "$reason"
      fail "The $BRANCH branch on origin could not be read." $status
    }
  fi
  entries=$(git ls-tree --full-tree "$tip") ||
    fail "The $BRANCH branch on origin changed while this ran. Run this again." $?
  if ! [[ $entries =~ $ONLY_HISTORY ]]; then
    fail "The $BRANCH branch on origin holds something other than $FILE, so it was not replaced. Rename or delete that branch, then run this again."
  fi
fi

blob=$(git hash-object -w --no-filters -- "$history")
tree=$(printf '100644 blob %s\t%s\n' "$blob" "$FILE" | git mktree)
commit=$(git commit-tree -m 'Update Repo City history' "$tree")

# The lease makes the push fail unless the branch is still what was looked at above, or still absent.
output=$(git push --force-with-lease="$REF:$tip" --no-follow-tags --recurse-submodules=no -- "$url" "$commit:$REF" 2>&1) || {
  status=$?
  print_reason "$output"
  case $output in
    *'stale info'* | *'but expected'* | *'reference already exists'*)
      fail "The $BRANCH branch on origin changed while this ran, so it was not replaced. Run this again." $status
      ;;
  esac
  fail "The $BRANCH branch could not be pushed. If GitHub refused it, check three things: the workflow has \"permissions: contents: write\", no branch protection rule or ruleset covers $BRANCH, and \"persist-credentials\" is left on in actions/checkout." $status
}
printf 'Published %s to the %s branch\n' "$FILE" "$BRANCH"
