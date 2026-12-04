
const express = require("express");
const crypto = require("crypto");
const router = express.Router();

router.use(express.urlencoded({ extended: false }));

const { db } = require("../config/firebase");
const { FieldValue } = require("firebase-admin/firestore");
const authMiddleware = require("../middleware/authMiddleware");

const paymentsCollection = db.collection("payments");
const usersCollection = db.collection("users");
const pointTransactionsCollection = db.collection("pointTransactions");

// Fixed packages. Never accept prices or points from the frontend.
const PACKAGES = Object.freeze({
    starter: { name: "Starter", points: 100, amount: 50 },
    standard: { name: "Standard", points: 250, amount: 100 },
    premium: { name: "Premium", points: 600, amount: 200 },
    ultimate: { name: "Ultimate", points: 1500, amount: 400 }
});

const isLive =
    String(process.env.SSLCOMMERZ_IS_LIVE).toLowerCase() === "true";

const gatewayBase = isLive
    ? "https://securepay.sslcommerz.com"
    : "https://sandbox.sslcommerz.com";

const frontendBase = (
    process.env.FRONTEND_URL ||
    "https://campus-lost-and-found-53c34.web.app"
).replace(/\/$/, "");

const backendBase = (
    process.env.BACKEND_URL ||
    "https://campus-lost-and-found-1fq4.onrender.com"
).replace(/\/$/, "");

function getCredentials() {
    const storeId = process.env.SSLCOMMERZ_STORE_ID;
    const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD;

    if (!storeId || !storePassword) {
        throw new Error("SSLCommerz credentials are not configured.");
    }

    return { storeId, storePassword };
}

function cleanText(value, maxLength = 50) {
    return String(value || "")
        .trim()
        .replace(/[<>\r\n]/g, "")
        .slice(0, maxLength);
}

function validBangladeshPhone(value) {
    return /^(?:\+?88)?01[3-9]\d{8}$/.test(
        String(value || "").replace(/[\s-]/g, "")
    );
}

// Ask SSLCommerz to verify a transaction.
async function validateWithSslCommerz(valId) {
    const { storeId, storePassword } = getCredentials();

    const url = new URL(
        `${gatewayBase}/validator/api/validationserverAPI.php`
    );

    url.searchParams.set("val_id", valId);
    url.searchParams.set("store_id", storeId);
    url.searchParams.set("store_passwd", storePassword);
    url.searchParams.set("format", "json");

    const response = await fetch(url);

    if (!response.ok) {
        throw new Error("SSLCommerz validation request failed.");
    }

    return response.json();
}

// Update payment status without overwriting an already credited payment.
async function markPaymentStatus(tranId, status, extra = {}) {
    if (!tranId) return;

    const paymentRef = paymentsCollection.doc(String(tranId));

    await db.runTransaction(async (transaction) => {
        const paymentDoc = await transaction.get(paymentRef);

        if (!paymentDoc.exists || paymentDoc.data().credited === true) {
            return;
        }

        transaction.update(paymentRef, {
            status,
            updated_at: FieldValue.serverTimestamp(),
            ...extra
        });
    });
}

// Verify payment and credit points exactly once.
async function verifyAndCredit(body) {
    const tranId = cleanText(body.tran_id, 30);
    const valId = cleanText(body.val_id, 100);

    if (!tranId || !valId) {
        throw new Error("Missing transaction or validation ID.");
    }

    const paymentRef = paymentsCollection.doc(tranId);
    const paymentSnapshot = await paymentRef.get();

    if (!paymentSnapshot.exists) {
        throw new Error("Payment record not found.");
    }

    const payment = paymentSnapshot.data();

    // Verify directly with SSLCommerz.
    const validation = await validateWithSslCommerz(valId);

    const validationStatus =
        String(validation.status || "").toUpperCase();

    const validStatus =
        validationStatus === "VALID" ||
        validationStatus === "VALIDATED";

    const amount = Number(validation.amount);
    const expectedAmount = Number(payment.amount);

    const validAmount =
        Number.isFinite(amount) &&
        amount.toFixed(2) === expectedAmount.toFixed(2);

    const validIdentity =
        String(validation.tran_id || "") === tranId;

    const validValidationId =
        !validation.val_id ||
        String(validation.val_id) === valId;

    const validCurrency =
        String(validation.currency || "").toUpperCase() === "BDT";

    const validRisk =
        String(validation.risk_level ?? "0") === "0";

    const validStore =
        !validation.store_id ||
        String(validation.store_id) ===
            String(process.env.SSLCOMMERZ_STORE_ID);

    if (
        !validStatus ||
        !validAmount ||
        !validIdentity ||
        !validValidationId ||
        !validCurrency ||
        !validRisk ||
        !validStore
    ) {
        await markPaymentStatus(tranId, "verification_failed", {
            validation_status: validationStatus || "UNKNOWN",
            validation_checked_at: FieldValue.serverTimestamp()
        });

        throw new Error(
            "Payment verification failed. Points were not added."
        );
    }

    const userRef = usersCollection.doc(String(payment.user_id));

    const pointTransactionRef =
        pointTransactionsCollection.doc(`purchase_${tranId}`);

    // Firestore transaction prevents duplicate point credits.
    return db.runTransaction(async (transaction) => {
        const [latestPayment, userDoc, pointTransaction] =
            await Promise.all([
                transaction.get(paymentRef),
                transaction.get(userRef),
                transaction.get(pointTransactionRef)
            ]);

        if (!latestPayment.exists) {
            throw new Error("Payment record not found.");
        }

        const latestData = latestPayment.data();

        if (
            latestData.credited === true ||
            pointTransaction.exists
        ) {
            return {
                credited: false,
                alreadyCredited: true,
                points: latestData.points
            };
        }

        if (!userDoc.exists) {
            throw new Error("User account was not found.");
        }

        const currentBalance = Number(
            userDoc.data().points_balance || 0
        );

        const points = Number(latestData.points);

        if (
            !Number.isSafeInteger(currentBalance) ||
            currentBalance < 0 ||
            !Number.isSafeInteger(points) ||
            points <= 0 ||
            currentBalance + points > Number.MAX_SAFE_INTEGER
        ) {
            throw new Error("User points balance is invalid.");
        }

        const newBalance = currentBalance + points;

        transaction.update(userRef, {
            points_balance: newBalance,
            total_points_received: FieldValue.increment(points)
        });

        transaction.create(pointTransactionRef, {
            id: pointTransactionRef.id,
            user_id: Number(latestData.user_id),
            type: "purchase_credit",
            points,
            amount: Number(latestData.amount),
            currency: "BDT",
            tran_id: tranId,
            reason: `Purchased ${latestData.package_name} points package`,
            created_at: FieldValue.serverTimestamp()
        });

        transaction.update(paymentRef, {
            status: "paid",
            credited: true,
            val_id: valId,
            bank_tran_id: cleanText(validation.bank_tran_id, 100),
            card_type: cleanText(validation.card_type, 50),
            validation_status: validationStatus,
            risk_level: String(validation.risk_level ?? "0"),
            paid_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
            balance_after_credit: newBalance
        });

        return {
            credited: true,
            alreadyCredited: false,
            points,
            newBalance
        };
    });
}

function redirectToProfile(res, result) {
    return res.redirect(
        303,
        `${frontendBase}/profile.html?payment=${encodeURIComponent(result)}`
    );
}

// =====================================
// INITIATE PAYMENT
// =====================================

router.post("/initiate", authMiddleware, async (req, res) => {
    try {
        const packageId = String(req.body?.package_id || "");
        const selectedPackage = PACKAGES[packageId];

        if (!selectedPackage) {
            return res.status(400).json({
                message: "Please select a valid points package."
            });
        }

        const userId = Number(req.user.id);
        const userRef = usersCollection.doc(String(userId));
        const userDoc = await userRef.get();

        if (!userDoc.exists) {
            return res.status(404).json({
                message: "User account not found."
            });
        }

        const user = userDoc.data();

        const phone = String(
            req.body?.phone || user.phone || ""
        ).replace(/[\s-]/g, "");

        if (!validBangladeshPhone(phone)) {
            return res.status(400).json({
                message:
                    "Enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX)."
            });
        }

        const { storeId, storePassword } = getCredentials();

        const tranId =
            `CLF${Date.now()}${crypto.randomBytes(3).toString("hex")}`;

        const paymentRef = paymentsCollection.doc(tranId);

        await paymentRef.create({
            tran_id: tranId,
            user_id: userId,
            user_email: cleanText(user.email, 100),
            package_id: packageId,
            package_name: selectedPackage.name,
            points: selectedPackage.points,
            amount: selectedPackage.amount,
            currency: "BDT",
            status: "pending",
            credited: false,
            created_at: FieldValue.serverTimestamp()
        });

        const form = new URLSearchParams({
            store_id: storeId,
            store_passwd: storePassword,
            total_amount: selectedPackage.amount.toFixed(2),
            currency: "BDT",
            tran_id: tranId,

            success_url: `${backendBase}/api/payments/success`,
            fail_url: `${backendBase}/api/payments/fail`,
            cancel_url: `${backendBase}/api/payments/cancel`,
            ipn_url: `${backendBase}/api/payments/ipn`,

            cus_name: cleanText(user.name || "Campus User", 50),
            cus_email: cleanText(user.email, 50),
            cus_add1: "Campus Lost & Found",
            cus_city: "Bangladesh",
            cus_postcode: "0000",
            cus_country: "Bangladesh",
            cus_phone: phone,

            shipping_method: "NO",
            product_name: `${selectedPackage.points} Campus Points`,
            product_category: "topup",
            product_profile: "non-physical-goods",
            num_of_item: "1",

            value_a: String(userId)
        });

        const gatewayResponse = await fetch(
            `${gatewayBase}/gwprocess/v4/api.php`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body: form
            }
        );

        const gatewayData = await gatewayResponse.json();

        if (
            !gatewayResponse.ok ||
            gatewayData.status !== "SUCCESS" ||
            !gatewayData.GatewayPageURL
        ) {
            await markPaymentStatus(tranId, "initiation_failed", {
                gateway_error: cleanText(
                    gatewayData.failedreason ||
                    "Unable to create SSLCommerz session.",
                    300
                )
            });

            return res.status(502).json({
                message: "Unable to start payment. Please try again later."
            });
        }

        // Save the SSLCommerz session information.
        await paymentRef.update({
            session_key: cleanText(gatewayData.sessionkey, 100),
            gateway_url: gatewayData.GatewayPageURL,
            updated_at: FieldValue.serverTimestamp()
        });

        // Return compatible checkout URL field names.
        // The frontend can now read gatewayPageURL or gateway_url.
        return res.status(200).json({
            message: "Payment session created.",
            gatewayPageURL: gatewayData.GatewayPageURL,
            GatewayPageURL: gatewayData.GatewayPageURL,
            gateway_url: gatewayData.GatewayPageURL,
            checkout_url: gatewayData.GatewayPageURL
        });

    } catch (error) {
        console.error(
            "SSLCommerz initiation error:",
            error.message
        );

        return res.status(500).json({
            message: "Could not start payment. Please try again."
        });
    }
});

// =====================================
// SUCCESS CALLBACK
// =====================================

router.post("/success", async (req, res) => {
    try {
        await verifyAndCredit(req.body || {});
        return redirectToProfile(res, "success");

    } catch (error) {
        console.error(
            "SSLCommerz success callback error:",
            error.message
        );

        return redirectToProfile(res, "verification-pending");
    }
});

// =====================================
// FAILURE CALLBACK
// =====================================

router.post("/fail", async (req, res) => {
    try {
        await markPaymentStatus(req.body?.tran_id, "failed");
    } catch (error) {
        console.error("Payment failure callback error:", error.message);
    }

    return redirectToProfile(res, "failed");
});

// =====================================
// CANCEL CALLBACK
// =====================================

router.post("/cancel", async (req, res) => {
    try {
        await markPaymentStatus(req.body?.tran_id, "cancelled");
    } catch (error) {
        console.error("Payment cancel callback error:", error.message);
    }

    return redirectToProfile(res, "cancelled");
});

// =====================================
// IPN NOTIFICATION
// =====================================

router.post("/ipn", async (req, res) => {
    try {
        const body = req.body || {};

        if (
            String(body.status || "").toUpperCase() === "VALID" ||
            body.val_id
        ) {
            await verifyAndCredit(body);
        } else if (body.tran_id) {
            await markPaymentStatus(
                body.tran_id,
                String(body.status || "unknown").toLowerCase()
            );
        }

        return res.status(200).send("IPN received");

    } catch (error) {
        console.error(
            "SSLCommerz IPN processing error:",
            error.message
        );

        return res.status(200).send(
            "IPN received; verification not completed"
        );
    }
});

module.exports = router;
