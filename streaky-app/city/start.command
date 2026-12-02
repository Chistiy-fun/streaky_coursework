#!/bin/zsh
set -eu
cd -- "${0:A:h}"
wifi_ip=$(/usr/sbin/ipconfig getifaddr en0 2>/dev/null || true)
print 'На Mac открой http://127.0.0.1:8000/'
if [[ -n "$wifi_ip" ]]; then
  print "На телефоне в той же Wi-Fi-сети открой http://${wifi_ip}:8000/"
fi
print 'Для остановки нажми Ctrl+C.'
exec python3 server.py
