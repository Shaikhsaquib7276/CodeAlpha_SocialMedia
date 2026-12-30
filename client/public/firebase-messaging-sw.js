/* Firebase's notification payload displays when the web app is in the background.
   No private content is cached and Firebase config contains public identifiers only. */
importScripts("/api/v1/push/config.js");
if(self.CL_FIREBASE_CONFIG){
 importScripts("https://www.gstatic.com/firebasejs/10.13.2/firebase-app-compat.js","https://www.gstatic.com/firebasejs/10.13.2/firebase-messaging-compat.js");
 firebase.initializeApp(self.CL_FIREBASE_CONFIG);
 firebase.messaging();
}
