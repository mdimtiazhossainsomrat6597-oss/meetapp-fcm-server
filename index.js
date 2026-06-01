const express = require('express');
const cors = require('cors');
const admin = require('firebase-admin');

const app = express();
app.use(cors());
app.use(express.json());

// Firebase Admin SDK initialize
const serviceAccount = {
  type: "service_account",
  project_id: "photo-share-app-c65fd",
  private_key_id: "8a7b6721e86ed9b6c36cf98b778d8c5ca536b65f",
  private_key: process.env.FIREBASE_PRIVATE_KEY
    ? process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n')
    : "",
  client_email: "firebase-adminsdk-fbsvc@photo-share-app-c65fd.iam.gserviceaccount.com",
  client_id: "102428785837253186901",
  auth_uri: "https://accounts.google.com/o/oauth2/auth",
  token_uri: "https://oauth2.googleapis.com/token",
  auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
  client_x509_cert_url: "https://www.googleapis.com/robot/v1/metadata/x509/firebase-adminsdk-fbsvc%40photo-share-app-c65fd.iam.gserviceaccount.com"
};

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL: "https://photo-share-app-c65fd-default-rtdb.asia-southeast1.firebasedatabase.app"
});

const db = admin.database();
const messaging = admin.messaging();

// Health check
app.get('/', (req, res) => {
  res.json({ status: 'MeetApp FCM Server চালু আছে ✅' });
});

// Send notification endpoint
app.post('/send-notification', async (req, res) => {
  try {
    const { targetUid, playerIds, title, body, data } = req.body;

    if (!title || !body) {
      return res.status(400).json({ error: 'title এবং body দরকার' });
    }

    let tokens = [];

    if (playerIds === 'ALL') {
      // সবার FCM token নাও
      const snap = await db.ref('fcmTokens').once('value');
      const fcmData = snap.val() || {};
      tokens = Object.values(fcmData)
        .map(u => u.token)
        .filter(Boolean);
    } else if (targetUid) {
      // নির্দিষ্ট user এর token নাও
      const snap = await db.ref(`fcmTokens/${targetUid}`).once('value');
      const val = snap.val();
      if (val && val.token) tokens = [val.token];
    } else if (Array.isArray(playerIds) && playerIds.length > 0) {
      // Multiple uid থেকে token নাও
      const snaps = await Promise.all(
        playerIds.map(uid => db.ref(`fcmTokens/${uid}`).once('value'))
      );
      tokens = snaps.map(s => s.val() && s.val().token).filter(Boolean);
    }

    if (tokens.length === 0) {
      return res.status(200).json({ success: true, recipients: 0, message: 'কোনো token পাওয়া যায়নি' });
    }

    // FCM message পাঠাও
    const message = {
      notification: { title, body },
      data: {
        title,
        body,
        ...(data || {})
      },
      webpush: {
        notification: {
          title,
          body,
          icon: '/icon.png',
          badge: '/icon.png',
          vibrate: [200, 100, 200],
        },
        fcmOptions: { link: 'https://photo-share-app-c65fd.web.app' }
      },
      android: {
        priority: 'high',
        notification: { sound: 'default', channelId: 'meetapp_notif' }
      },
      apns: {
        payload: { aps: { sound: 'default', badge: 1 } }
      },
      tokens: tokens
    };

    const response = await messaging.sendEachForMulticast(message);
    console.log(`✅ Sent: ${response.successCount}, Failed: ${response.failureCount}`);

    // মেয়াদোত্তীর্ণ token সরাও
    const removePromises = [];
    response.responses.forEach((resp, idx) => {
      if (!resp.success) {
        const code = resp.error && resp.error.code;
        if (code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token') {
          const token = tokens[idx];
          // এই token টা DB থেকে সরাও
          db.ref('fcmTokens').orderByChild('token').equalTo(token).once('value', snap => {
            snap.forEach(child => child.ref.remove());
          });
        }
      }
    });

    return res.status(200).json({
      success: true,
      recipients: response.successCount,
      failed: response.failureCount
    });

  } catch (err) {
    console.error('❌ Error:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ MeetApp FCM Server চলছে port ${PORT} এ`);
});
