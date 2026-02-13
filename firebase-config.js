// TFG Power Rankings — Firebase Configuration
//
// SETUP INSTRUCTIONS:
// 1. Go to https://console.firebase.google.com
// 2. Create a new project (e.g., "tfg-rankings")
// 3. Go to Project Settings > General > Your apps > Add web app
// 4. Copy the firebaseConfig object and paste it below
// 5. Go to Firestore Database > Create database > Start in test mode
// 6. In Firestore Rules, set:
//
//    rules_version = '2';
//    service cloud.firestore {
//      match /databases/{database}/documents {
//        match /{document=**} {
//          allow read, write: if true;
//        }
//      }
//    }

const firebaseConfig = {
  apiKey: "AIzaSyBOZ9fWv6ZeyUKxIdNOWmPyTyIpbIaiPHQ",
  authDomain: "tfg-rankings.firebaseapp.com",
  projectId: "tfg-rankings",
  storageBucket: "tfg-rankings.firebasestorage.app",
  messagingSenderId: "675996784512",
  appId: "1:675996784512:web:328a2e155bd4d5a2051365"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();
