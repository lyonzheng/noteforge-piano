(() => {
  const root=document.getElementById("staff")||document.getElementById("exercise-staff")||document.getElementById("practice-staff");
  if(!root)return;
  const names=["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"];
  const letterIndex={C:0,D:1,E:2,F:3,G:4,A:5,B:6};
  function renderNote(midi,clef="treble"){
    const mount=document.getElementById("staff")||document.getElementById("exercise-staff")||document.getElementById("practice-staff");
    if(!mount)return;
    mount.replaceChildren();
    const n=Number(midi), name=names[((n%12)+12)%12], octave=Math.floor(n/12)-1;
    const letter=name[0], sharp=name.includes("♯");
    const anchor=clef==="bass"?{letter:"G",octave:2}: {letter:"E",octave:4};
    const diatonic=(octave*7+letterIndex[letter])-(anchor.octave*7+letterIndex[anchor.letter]);
    const y=114-diatonic*8;
    const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg");
    svg.setAttribute("viewBox","0 0 340 160");svg.setAttribute("role","img");svg.setAttribute("aria-label",(clef==="bass"?"Bass":"Treble")+" clef note "+name+octave);
    for(let i=0;i<5;i++){
      const line=document.createElementNS(ns,"line");line.setAttribute("x1","24");line.setAttribute("x2","316");
      line.setAttribute("y1",String(50+i*16));line.setAttribute("y2",String(50+i*16));
      line.setAttribute("stroke","#747990");line.setAttribute("stroke-width","1.3");svg.appendChild(line);
    }
    const clefText=document.createElementNS(ns,"text");clefText.setAttribute("x","32");clefText.setAttribute("y",clef==="bass"?"91":"103");clefText.setAttribute("font-size","57");clefText.setAttribute("fill","#6558d3");clefText.textContent=clef==="bass"?"𝄢":"𝄞";svg.appendChild(clefText);
    const step=diatonic;
    for(let s=-10;s<=18;s+=2){
      const ledgerNeeded=step<0 ? (s<0&&s>=step) : (step>8&&s>8&&s<=step);
      if(ledgerNeeded){
        const ly=114-s*8,ledger=document.createElementNS(ns,"line");
        ledger.setAttribute("x1","164");ledger.setAttribute("x2","204");ledger.setAttribute("y1",String(ly));ledger.setAttribute("y2",String(ly));ledger.setAttribute("stroke","#747990");ledger.setAttribute("stroke-width","1.3");svg.appendChild(ledger);
      }
    }
    if(sharp){const acc=document.createElementNS(ns,"text");acc.setAttribute("x","158");acc.setAttribute("y",String(y+5));acc.setAttribute("font-size","22");acc.setAttribute("fill","#292c46");acc.textContent="♯";svg.appendChild(acc);}
    const head=document.createElementNS(ns,"ellipse");head.setAttribute("cx","184");head.setAttribute("cy",String(y));head.setAttribute("rx","8");head.setAttribute("ry","5.5");head.setAttribute("transform","rotate(-18 184 "+y+")");head.setAttribute("fill","#292c46");svg.appendChild(head);
    const stem=document.createElementNS(ns,"line");
    if(y>=82){stem.setAttribute("x1","191");stem.setAttribute("x2","191");stem.setAttribute("y1",String(y));stem.setAttribute("y2",String(y-34));}
    else{stem.setAttribute("x1","177");stem.setAttribute("x2","177");stem.setAttribute("y1",String(y));stem.setAttribute("y2",String(y+34));}
    stem.setAttribute("stroke","#292c46");stem.setAttribute("stroke-width","2");svg.appendChild(stem);
    mount.appendChild(svg);
  }
  window.PianoQuestNotation={renderNote};
})();
