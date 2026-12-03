/* Install promotion is capability driven; Safari gets manual installation help. */
(function () {
  'use strict';
  var bar=document.getElementById('pwaInstall'),button=document.getElementById('installApp'),help=document.getElementById('installHelp');
  var deferred=null,installed=window.matchMedia('(display-mode: standalone)'),dismissed=0,knownInstalled=false;
  try{dismissed=Number(localStorage.getItem('zee-install-dismissed'))||0;knownInstalled=localStorage.getItem('zee-pwa-installed')==='1';}catch(_){}
  var iosSafari=(/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1))&&/Safari/.test(navigator.userAgent)&&!/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent);
  function standalone(){return installed.matches||navigator.standalone===true;}
  function markInstalled(){knownInstalled=true;try{localStorage.setItem('zee-pwa-installed','1');}catch(_){}bar.hidden=true;help.hidden=true;}
  function render(){if(standalone())markInstalled();bar.hidden=standalone()||knownInstalled||Date.now()-dismissed<7*86400000||(!deferred&&!iosSafari)||!document.documentElement.dataset.build;document.getElementById('alreadyInstalled').hidden=!iosSafari||Boolean(deferred);}
  window.addEventListener('beforeinstallprompt',function(event){event.preventDefault();deferred=event;knownInstalled=false;try{localStorage.removeItem('zee-pwa-installed');}catch(_){}render();});
  window.addEventListener('appinstalled',function(){deferred=null;markInstalled();});
  document.getElementById('alreadyInstalled').onclick=markInstalled;
  if(installed.addEventListener)installed.addEventListener('change',render);
  document.getElementById('dismissInstall').onclick=function(){dismissed=Date.now();try{localStorage.setItem('zee-install-dismissed',String(dismissed));}catch(_){}render();};
  button.onclick=async function(){
    if(deferred){
      var prompt=deferred;deferred=null;
      try{await prompt.prompt();await prompt.userChoice;}catch(_){help.textContent='Bitte die Installationsfunktion im Browsermenü verwenden.';help.hidden=false;}
      render();
    }else if(iosSafari){help.hidden=!help.hidden;button.setAttribute('aria-expanded',String(!help.hidden));}
  };
  render();
  if(document.documentElement.dataset.build&&'serviceWorker' in navigator&&window.isSecureContext){
    window.addEventListener('load',function(){
      navigator.serviceWorker.register('./service-worker.js',{updateViaCache:'none'}).then(function(registration){
        document.addEventListener('visibilitychange',function(){if(!document.hidden&&navigator.onLine)registration.update().catch(function(){});});
      }).catch(function(){window.dispatchEvent(new CustomEvent('pwa-cache-error'));});
    });
  }
})();
