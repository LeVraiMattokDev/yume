#!/bin/bash
W=${WORK:?set WORK to a scratch folder that holds a patched clone in yume-src}
[ -f $W/cap/demo.pid ] && kill $(cat $W/cap/demo.pid) 2>/dev/null && sleep 2
rm -rf "$W/demo" $W/cap/ready.json
cd $W/yume-src
YUME_DEMO_HOME=$W/demo PROMO_SITE=$W/cap/site PROMO_READY=$W/cap/ready.json nohup node scripts/promo-demo.mjs $W/cap/hold.mjs > $W/cap/demo.log 2>&1 &
echo $! > $W/cap/demo.pid
for i in $(seq 80); do [ -f $W/cap/ready.json ] && break; sleep .5; done; cat $W/cap/ready.json || tail -20 $W/cap/demo.log
