"""Plays every path through the timeline without drawing it, and prints each change of view.
Start the site first (npm run dev), then: python3 tools/test/flow.py [http://localhost:5173]
Needs: pip install playwright, and Chrome. Set CHROME to its path if Playwright has no browser of its own."""

import os, sys
from playwright.sync_api import sync_playwright

URL = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5173").rstrip("/")
JS = """async()=>{window.E=create({manual:true,low:true});E.pr=.3;E.resize();await E.load(await manifest());E.draw=()=>{};const out=[];let last='';E.sound.boom=v=>out.push('   boom '+v);
const st=()=>{const i=E.info();return [i.view,i.mode,i.done?'done':'',i.blind?'blind':'',i.canGround?'':'noGround','hush'+(i.hush>.5?1:0)].join(' ')};
const run=(n,secs)=>{out.push('# '+n);last='';for(let t=0;t<secs;t+=.05){E.tick(.05);const s=st();if(s!==last){out.push((E.mode==='live'?'tc '+E.tc.toFixed(2)+' u '+E.u.toFixed(3):'s '+E.s.toFixed(2))+' | '+s);last=s}}};
E.setView('ground');E.seek(.59);E.play();run('ground through contact',30);
E.seek(.36);out.push('choose again -> '+E.view);
E.seek(.8);out.push('scrub past -> '+E.view);E.seek(.66);out.push('scrub to tc3.6 -> '+E.view);E.seek(.3);out.push('back -> '+E.view);
E.sacrifice('theirs');run('end theirs, ground',16);E.rewind();out.push('again -> '+E.view);
E.sacrifice('ours');run('end ours, ground',16);E.rewind();
E.setView('gap');E.sacrifice('ours');run('end ours, between',16);E.setView('ground');out.push('ground after ours is gone -> '+E.view);E.rewind();
E.setView('space');E.seek(.59);E.play();run('orbit through contact',26);E.setView('ground');out.push('ground when all gone -> '+E.view);E.play();out.push('replay -> '+E.view+' '+E.u);
E.still=true;E.setView('ground');E.sacrifice('ours');E.s=4.4;E.tick(.01);out.push('reduced motion: white '+E.mFinal.uniforms.uWhite.value+' black '+E.black.toFixed(2));return out}"""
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
