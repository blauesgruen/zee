/* Persistent per-employee snapshots and a per-day outbox. No PIN is stored here. */
(function (root) {
  'use strict';
  function create(storage, prefix) {
    function read(key) { var raw=storage.getItem(prefix+key); return raw ? JSON.parse(raw) : null; }
    function write(key,value) { storage.setItem(prefix+key,JSON.stringify(value)); }
    function pending(id) {
      var keys=[], result=[];
      for(var i=0;i<storage.length;i++)keys.push(storage.key(i));
      keys.forEach(function(key){if(key.indexOf(prefix+'change:'+id+':')===0){var value=JSON.parse(storage.getItem(key));if(value)result.push(value);}});
      return result.sort(function(a,b){return a.entry.work_date.localeCompare(b.entry.work_date);});
    }
    return {
      profile:function(id){return read('profile:'+id);},
      saveProfile:function(profile){write('profile:'+profile.person.id,profile);},
      active:function(){return read('active');},
      activate:function(id){write('active',{id:id});},
      deactivate:function(){storage.removeItem(prefix+'active');},
      pending:pending,
      queue:function(id,entry,baseVersion){
        var key='change:'+id+':'+entry.work_date, old=read(key);
        var change={entry:entry,baseVersion:old?old.baseVersion:baseVersion,mutationId:root.crypto.randomUUID()};
        write(key,change);return change;
      },
      acknowledge:function(id,sent,entries){
        sent.forEach(function(change){
          var key='change:'+id+':'+change.entry.work_date,current=read(key);
          if(!current)return;
          if(current.mutationId===change.mutationId)storage.removeItem(prefix+key);
          else {
            var remote=entries.find(function(entry){return entry.work_date===change.entry.work_date;});
            if(remote){current.baseVersion=remote.version;write(key,current);}
          }
        });
      },
      resolve:function(id,date,remote,keepLocal){
        var key='change:'+id+':'+date,change=read(key);
        if(!change)return;
        if(keepLocal){change.baseVersion=remote?remote.version:0;change.mutationId=root.crypto.randomUUID();write(key,change);}
        else storage.removeItem(prefix+key);
      }
    };
  }
  var api={create:create};
  if(typeof module!=='undefined')module.exports=api;else root.OfflineStore=api;
})(typeof globalThis!=='undefined'?globalThis:this);
