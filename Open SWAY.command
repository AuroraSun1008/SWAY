#!/bin/zsh
# Start just this local project. The preview stops with its Terminal session.
cd -- "${0:A:h}"
exec /usr/bin/python3 ./serve.py
