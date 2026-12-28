"""Prints the time per frame of every scene. On a computer without a graphics chip, only compare the numbers with each other.
Start the site first (npm run dev), then: python3 tools/test/perf.py [http://localhost:5173]
Needs: pip install playwright, and Chrome. Set CHROME to its path if Playwright has no browser of its own."""

import os, sys
from playwright.sync_api import sync_playwright

URL = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5173").rstrip("/")
JS = """async()=>{window.E=create({manual:true,low:true});E.pr=1;E.resize();await E.load(await manifest());const g=E.r.getContext(),px=new Uint8Array(4),fin=()=>{E.r.setRenderTarget(null);g.readPixels(0,0,1,1,g.RGBA,g.UNSIGNED_BYTE,px)};E.manual=false;const out=[];
const T=(n,o)=>{Object.assign(E,{mode:'live',s:0,view:'ground',cutW:0,playing:false},o);const f=()=>{const t=performance.now();E.time+=.03;E.apply(.03);E.draw();fin();return performance.now()-t};const first=f();f();f();let s=0;for(let i=0;i<5;i++)s+=f();out.push(n.padEnd(26)+' first '+first.toFixed(0).padStart(6)+'  then '+(s/5).toFixed(0).padStart(5)+' ms')};
const tc=t=>.6+t/24*.4;
T('orbit',{view:'space',u:.3});T('ground, red sky',{u:.3});T('ground, just before contact',{u:.59});T('fall 2.0 s',{u:tc(2)});T('fall 4.5 s',{u:tc(4.5)});T('impact',{u:tc(6)});T('end theirs, cracks',{mode:'theirs',s:1.5,u:.24});T('end theirs, blast',{mode:'theirs',s:4,u:.24});T('end theirs, blast late',{mode:'theirs',s:8,u:.24});T('end ours, river',{mode:'ours',s:2,u:.24});T('end ours, wall',{mode:'ours',s:3.3,u:.24});T('orbit collision',{view:'space',u:tc(9)});return out}"""
with sync_playwright() as p:
    b = p.chromium.launch(
        executable_path=os.environ.get("CHROME"),
        args=[
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--ignore-gpu-blocklist",
        ],
    )
    g = b.new_page(viewport={"width": 300, "height": 500})
    g.set_default_timeout(280000)
    g.on("pageerror", lambda e: print("ERROR", e))
    g.goto(URL + "/?test")
    g.wait_for_function("() => !!window.create")
    print("\n".join(g.evaluate(JS)))
    b.close()
