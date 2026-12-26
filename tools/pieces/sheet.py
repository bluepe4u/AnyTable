import sys; from pieces import *
reset(); only=sys.argv[1:] 
names=only or list(ALL)
for i,n in enumerate(names):
    g=ALL[n](); g.location=((i%5)*2.6,-(i//5)*2.9,.13 if n=='Magnifier' else 0)
    if n in('House',): g.rotation_euler.z=radians(-28)
    if n=='Die': g.rotation_euler.z=radians(25)
    if n=='Hat': g.rotation_euler.z=radians(-35)
    if n=='Moon': g.location.z=.8
obj('floor',[(-60,-60,0),(60,-60,0),(60,60,0),(-60,60,0)],[(0,1,2,3)],mat('fl','#f9a8c9',.6))
c=min(4,len(names)-1)*1.3; r=(len(names)-1)//5*1.45
world('#ffffff',.42); area((c-7,-r-3,9),(c,-r,0),3,900,'#fff0dc'); area((c+7,-r+6,5),(c,-r,.5),4,220,'#d8e4ff')
camera((c,-r-15,11),(c,-r,.4),52 if len(names)>5 else 75)
render('sheet.png',1500,900 if len(names)>5 else 600,40)
