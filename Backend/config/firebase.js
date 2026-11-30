
const { initializeApp, cert, getApps, applicationDefault } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

let app;

if (getApps().length) {
    app = getApps()[0];
} else if (process.env.NODE_ENV === "production") {
    // Cloud Run: use its attached service account
    app = initializeApp({
        credential: applicationDefault()
    });
} else {
    // Local development: use your existing service account key
    const serviceAccount = require("../private/serviceAccountKey.json");

    app = initializeApp({
        credential: cert(serviceAccount)
    });
}

const db = getFirestore(app);

module.exports = {
    admin: require("firebase-admin"),
    db
};
