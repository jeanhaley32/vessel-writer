#!/bin/bash
# Stop at the first thing that goes wrong, and at a variable that is not there.
set -euo pipefail

# Every input is a variable. Always in quotes: a value can hold spaces, or anything else.
greeting="Hello, $NAME"
if [ "$TONE" = loud ]; then
  greeting="${greeting^^}!"
fi

# What is printed appears under the node while it runs. Say what happens, in words the owner can follow.
for ((n = 1; n <= TIMES; n++)); do
  echo "$greeting"
done

# The folder it starts in, /work, is empty and is thrown away afterwards. There is no network and no home folder.
# End with "exit 1" where what you checked is not right, so that the node says it failed.
