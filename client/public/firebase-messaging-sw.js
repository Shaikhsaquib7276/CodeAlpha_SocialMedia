// Handle notifications explicitly shown by the foreground client. Firebase
// continues to handle its own background notification click links.
self.addEventListener("notificationclick",event=>{
 const data=event.notification.data;
 if(!data?.connectLoopForeground)return;
 event.stopImmediatePropagation();
 event.notification.close();
 const raw=typeof data.path==="string"?data.path:"";
 const path=/^\/(?:calls|groups(?:\?chat=[a-f0-9]{24})?|notifications|settings|messages\/[a-f0-9]{24}|posts\/[a-f0-9]{24})$/.test(raw)?raw:"/notifications";
 const url=new URL(path,self.location.origin).href;
 event.waitUntil((async()=>{
  const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
  const existing=windows.find(client=>client.url===url);
  if(existing)return existing.focus();
  return self.clients.openWindow(url);
 })());
});
/* Firebase's notification payload displays when the web app is in the background.
   No private content is cached and Firebase config contains public identifiers only. */
importScripts("/api/v1/push/config.js");
if(self.CL_FIREBASE_CONFIG){
 importScripts("https://www.gstatic.com/firebasejs/10.13.2/firebase-app-compat.js","https://www.gstatic.com/firebasejs/10.13.2/firebase-messaging-compat.js");
 firebase.initializeApp(self.CL_FIREBASE_CONFIG);
 firebase.messaging();
}
