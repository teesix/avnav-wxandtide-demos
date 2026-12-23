# maakt site/index.html uit de vastgelegde DOM van AvNav (av/body.html)
import re,sys
b=open('av/body.html').read()
b=re.sub(r'^<body[^>]*>','',b); b=re.sub(r'</body>\s*$','',b)
b=re.sub(r'<div id="splash".*?</div></div>','',b,count=1)
# noChart-blok vervangen door het kaartelement
b,n=re.subn(r'<div class="noChart map">.*?</span></div></div></div>','<div class="map" id="kaart"></div>',b,count=1); assert n==1
b=b.replace('<div class="infoRight">ERROR</div>','<div class="infoRight"></div>')
b=re.sub(r'<div class="statusIcon (red|yellow)"></div>','',b)
b=re.sub(r'<span class="value"> connectionLost\s*Server connection lost</span>','<span class="value"> </span>',b)
b=re.sub(r'<audio.*?</audio>','',b); b=re.sub(r'<div class="toast undefined">.*?</div>','',b)
head="""<!DOCTYPE html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="user-scalable=no,width=device-width,initial-scale=1">
<title>RWS-laag demo (PoC)</title>
<link href="avnav/avnav-main.css" rel="stylesheet">
<link href="avnav/avnav-style.css" rel="stylesheet">
<link href="plugin/rws-laag/plugin.css" rel="stylesheet">
<link href="plugin/autohide/plugin.css" rel="stylesheet">
<link href="bevriezen.css" rel="stylesheet">
<style>#kaart{position:absolute;inset:0}
/* bronvermelding: één balkje onder het scherm (Leno, 21-12); het navigatiescherm eindigt erboven */
#navpage{bottom:18px}
#bronnen{position:fixed;left:0;right:0;bottom:0;height:18px;line-height:18px;font-size:11px;padding:0 6px;white-space:nowrap;overflow:hidden;background:var(--avnav-main-color,#546e7a);color:#fff;z-index:5;display:flex}
#bronnen a{color:#fff}
/* kleine schermen (Leno, 22-12): de waarschuwing en de licentielink blijven altijd zichtbaar; alleen de bronnen worden ingekort */
#bronnen .lang{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
#bronnen .vast{flex:0 0 auto}
/* weinig hoogte (telefoon liggend): de knoppen die niet passen, komen in een tweede kolom links ernaast */
.buttonContainer.main{flex-wrap:wrap-reverse;width:auto;align-content:flex-start}
/* smal scherm (telefoon staand): het RWS-venster past tussen de linkerrand en de knoppen */
@media (max-width:520px){.rwslPaneel{left:4px!important;width:auto}}</style>
</head>
"""
# bezoekers tellen (Leno, 23-12): GoatCounter, count.js zelf gehost (site/goatcounter/HERKOMST.txt); async, dus de demo
# hangt er niet van af
open('site/index.html','w').write(head+'<body style="display:block">'+b+'\n<div id="bronnen"><span class="lang"><span id="kaartBron"></span> · Scherm: AvNav (MIT) door Andreas Vogel (wellenvogel)</span><span class="vast">&nbsp;· Niet voor navigatie · <a href="licenties/">Bronnen en licenties</a></span></div>\n<script data-goatcounter="https://teesix.goatcounter.com/count" async src="goatcounter/count.js"></script>\n<script type="module" src="demo.js"></script>\n</body></html>\n')
# AvNav AlarmWidget.tsx r. 145: zonder actieve alarmen tekent AvNav de widget niet
s=open('site/index.html').read()
s,n=re.subn(r'<div class="widget   Alarm alarmWidget">.*?<span class="value"> </span></div></div></div></div>','',s,count=1); assert n==1
open('site/index.html','w').write(s)
# Tools-venster (Navigation tools) uit de vastgelegde AvNav-pagina met het venster open (av/tools.html), als <template>
t=open('av/tools.html').read()
m=re.search(r'<div class="overlay_cover_active".*?<div class="leftSection">',t); assert m
venster=m.group(0)[:-len('<div class="leftSection">')]
s=open('site/index.html').read()
s=s.replace('\n<script type="module" src="demo.js">','\n<template id="toolsVenster">'+venster+'</template>\n<script type="module" src="demo.js">',1)
open('site/index.html','w').write(s)
