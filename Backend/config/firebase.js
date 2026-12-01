
const {
    initializeApp,
    cert,
    getApps
} = require("firebase-admin/app");

const { getFirestore } = require("firebase-admin/firestore");

let app;

if (getApps().length > 0) {
    app = getApps()[0];

} else if (process.env.NODE_ENV === "production") {

    const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT;

    if (!serviceAccountJson) {
        throw new Error("FIREBASE_SERVICE_ACCOUNT is missing");
    }

    let serviceAccount;

    try {
        serviceAccount = JSON.parse(serviceAccountJson);
    } catch (error) {
        throw new Error("Invalid FIREBASE_SERVICE_ACCOUNT JSON");
    }

    app = initializeApp({
        credential: cert(serviceAccount),
        projectId: serviceAccount.project_id
    });

} else {

    const serviceAccount = require("../private/serviceAccountKey.json");

    app = initializeApp({
        credential: cert(serviceAccount),
        projectId: serviceAccount.project_id
    });
}

const db = getFirestore(app);

module.exports = {
    admin: require("firebase-admin"),
    db
};
