const express = require("express");
const router = express.Router();

const { db } = require("../config/firebase");

const {
    FieldValue,
    Timestamp
} = require("firebase-admin/firestore");

const authMiddleware = require("../middleware/authMiddleware");


// =====================================
// COLLECTIONS
// =====================================

const usersCollection = db.collection("users");
const lostCollection = db.collection("lostItems");
const foundCollection = db.collection("foundItems");
const claimsCollection = db.collection("claims");
const countersCollection = db.collection("counters");
const pointTransactionsCollection = db.collection("pointTransactions");


// =====================================
// HELPER FUNCTIONS
// =====================================

function normalizeData(data) {
    if (data === null || data === undefined) {
        return data;
    }

    if (data instanceof Timestamp) {
        return data.toDate().toISOString();
    }

    if (data instanceof Date) {
        return data.toISOString();
    }

    if (Array.isArray(data)) {
        return data.map(normalizeData);
    }

    if (typeof data === "object") {
        const result = {};

        for (const key of Object.keys(data)) {
            result[key] = normalizeData(data[key]);
        }

        return result;
    }

    return data;
}


function getItemCollection(itemType) {
    return itemType === "lost"
        ? "lostItems"
        : "foundItems";
}


function getValidItemType(value) {
    if (value === "lost" || value === "found") {
        return value;
    }

    return null;
}


// =====================================
// CLAIM PROOF UPLOAD CONFIGURATION
// Accepts one photo and one PDF document.
// Files are uploaded to Cloudinary.
// =====================================

const multer = require("multer");
const cloudinary = require("../config/cloudinary");
const streamifier = require("streamifier");

const MAX_PHOTO_SIZE = 5 * 1024 * 1024;
const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;

const proofUpload = multer({
    storage: multer.memoryStorage(),

    limits: {
        files: 2,
        fileSize: MAX_DOCUMENT_SIZE
    },

    fileFilter: (req, file, callback) => {
        const allowedImageTypes = [
            "image/jpeg",
            "image/png",
            "image/webp"
        ];

        if (
            file.fieldname === "proofPhoto" &&
            allowedImageTypes.includes(file.mimetype)
        ) {
            return callback(null, true);
        }

        if (
            file.fieldname === "proofDocument" &&
            file.mimetype === "application/pdf"
        ) {
            return callback(null, true);
        }

        return callback(
            new Error(
                "Upload one JPG, PNG or WEBP proof photo and one PDF proof document."
            )
        );
    }
});


function uploadBufferToCloudinary(buffer, options) {
    return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
            options,
            (error, result) => {
                if (error) return reject(error);
                resolve(result);
            }
        );

        streamifier.createReadStream(buffer).pipe(stream);
    });
}


// Verify the actual file signature, not just its extension or MIME type.
function hasValidFileSignature(file) {
    if (!file || !Buffer.isBuffer(file.buffer)) {
        return false;
    }

    const buffer = file.buffer;

    if (file.fieldname === "proofPhoto") {

        if (file.mimetype === "image/jpeg") {
            return buffer.length >= 3 &&
                buffer[0] === 0xff &&
                buffer[1] === 0xd8 &&
                buffer[2] === 0xff;
        }

        if (file.mimetype === "image/png") {
            return buffer.length >= 8 &&
                buffer.subarray(0, 8).equals(
                    Buffer.from([
                        0x89, 0x50, 0x4e, 0x47,
                        0x0d, 0x0a, 0x1a, 0x0a
                    ])
                );
        }

        if (file.mimetype === "image/webp") {
            return buffer.length >= 12 &&
                buffer.toString("ascii", 0, 4) === "RIFF" &&
                buffer.toString("ascii", 8, 12) === "WEBP";
        }
    }

    if (file.fieldname === "proofDocument") {
        return file.mimetype === "application/pdf" &&
            buffer.length >= 5 &&
            buffer.toString("ascii", 0, 5) === "%PDF-";
    }

    return false;
}


// Delete uploaded files if the claim cannot be created.
async function deleteUploadedProof(proof) {
    if (!proof) return;

    const deletions = [];

    if (proof.photo?.public_id) {
        deletions.push(
            cloudinary.uploader.destroy(proof.photo.public_id, {
                resource_type: "image"
            })
        );
    }

    if (proof.document?.public_id) {
        deletions.push(
            cloudinary.uploader.destroy(proof.document.public_id, {
                resource_type: "raw"
            })
        );
    }

    await Promise.allSettled(deletions);
}


// =====================================
// POST - CREATE A CLAIM
// SUPPORTS LOST AND FOUND ITEMS
// BOTH PROOF FILES AND MESSAGE ARE REQUIRED
// =====================================

router.post(
    "/",
    authMiddleware,
    (req, res) => {

        proofUpload.fields([
            { name: "proofPhoto", maxCount: 1 },
            { name: "proofDocument", maxCount: 1 }
        ])(req, res, async (uploadError) => {

            if (uploadError) {
                return res.status(400).json({
                    message: uploadError.message ||
                        "Unable to upload claim proof."
                });
            }

            let uploadedProof = {
                photo: null,
                document: null
            };

            try {

                const claimantUserId = Number(req.user.id);

                const itemType = getValidItemType(
                    req.body.itemType ||
                    req.body.item_type ||
                    "found"
                );

                const itemId = Number(
                    req.body.itemId ||
                    req.body.item_id ||
                    req.body.foundItemId
                );

                const message =
                    typeof req.body.message === "string"
                        ? req.body.message.trim()
                        : "";

                const proofPhoto =
                    req.files?.proofPhoto?.[0] || null;

                const proofDocument =
                    req.files?.proofDocument?.[0] || null;


                // Validate user ID.
                if (
                    !Number.isSafeInteger(claimantUserId) ||
                    claimantUserId <= 0
                ) {
                    return res.status(401).json({
                        message: "Invalid user account."
                    });
                }


                // Validate item type.
                if (!itemType) {
                    return res.status(400).json({
                        message: "Item type must be lost or found."
                    });
                }


                // Validate item ID.
                if (
                    !Number.isSafeInteger(itemId) ||
                    itemId <= 0
                ) {
                    return res.status(400).json({
                        message: "Please provide a valid item ID."
                    });
                }


                // Validate explanation.
                if (!message || message.length < 10) {
                    return res.status(400).json({
                        message: "Please explain why this item belongs to you (at least 10 characters)."
                    });
                }

                if (message.length > 1000) {
                    return res.status(400).json({
                        message: "Claim message cannot exceed 1000 characters."
                    });
                }


                // Both proof files are required.
                if (!proofPhoto || !proofDocument) {
                    return res.status(400).json({
                        message: "Both a proof photo and a PDF proof document are required."
                    });
                }


                // Validate file sizes.
                if (proofPhoto.size > MAX_PHOTO_SIZE) {
                    return res.status(400).json({
                        message: "Proof photo must be 5 MB or smaller."
                    });
                }

                if (proofDocument.size > MAX_DOCUMENT_SIZE) {
                    return res.status(400).json({
                        message: "Proof PDF must be 10 MB or smaller."
                    });
                }


                // Verify real file contents.
                if (
                    !hasValidFileSignature(proofPhoto) ||
                    !hasValidFileSignature(proofDocument)
                ) {
                    return res.status(400).json({
                        message: "One or more proof files are invalid. Upload a genuine image and PDF file."
                    });
                }


                // =====================================
                // UPLOAD PHOTO TO CLOUDINARY
                // =====================================

                const photoResult = await uploadBufferToCloudinary(
                    proofPhoto.buffer,
                    {
                        folder: "campus-lost-found/claim-proofs/photos",
                        resource_type: "image"
                    }
                );

                uploadedProof.photo = {
                    url: photoResult.secure_url,
                    public_id: photoResult.public_id,
                    original_name: proofPhoto.originalname,
                    mime_type: proofPhoto.mimetype,
                    size: proofPhoto.size
                };


                // =====================================
                // UPLOAD PDF TO CLOUDINARY
                // =====================================

                const documentResult = await uploadBufferToCloudinary(
                    proofDocument.buffer,
                    {
                        folder: "campus-lost-found/claim-proofs/documents",
                        resource_type: "raw",
                        use_filename: true,
                        unique_filename: true,
                        format: "pdf"
                    }
                );

                uploadedProof.document = {
                    url: documentResult.secure_url,
                    public_id: documentResult.public_id,
                    original_name: proofDocument.originalname,
                    mime_type: proofDocument.mimetype,
                    size: proofDocument.size
                };


                const userRef = usersCollection.doc(
                    String(claimantUserId)
                );

                const itemRef = db
                    .collection(getItemCollection(itemType))
                    .doc(String(itemId));

                const counterRef = countersCollection.doc("claims");


                // =====================================
                // FIRESTORE TRANSACTION
                // POINT DEDUCTION + CLAIM CREATION
                // =====================================

                const result = await db.runTransaction(
                    async (transaction) => {

                        // READ USER, ITEM AND COUNTER.
                        const userDoc = await transaction.get(userRef);
                        const itemDoc = await transaction.get(itemRef);
                        const counterDoc = await transaction.get(counterRef);


                        if (!userDoc.exists) {
                            throw new Error("USER_NOT_FOUND");
                        }

                        if (!itemDoc.exists) {
                            throw new Error("ITEM_NOT_FOUND");
                        }


                        const user = userDoc.data();
                        const item = itemDoc.data();


                        // Users cannot claim their own items.
                        if (Number(item.user_id) === claimantUserId) {
                            throw new Error("OWN_ITEM");
                        }


                        // Only approved and available items can be claimed.
                        if (
                            item.approval_status !== "approved" ||
                            item.claim_status === "claimed" ||
                            item.claimed === true
                        ) {
                            throw new Error("ITEM_NOT_AVAILABLE");
                        }


                        // Get claim points assigned by admin.
                        const requiredPoints = Number(
                            item.claim_points
                        );

                        if (
                            !Number.isSafeInteger(requiredPoints) ||
                            requiredPoints <= 0
                        ) {
                            throw new Error("INVALID_ITEM_POINTS");
                        }


                        // Get current point balance.
                        const currentBalance =
                            user.points_balance === undefined ||
                            user.points_balance === null
                                ? 0
                                : Number(user.points_balance);

                        if (
                            !Number.isSafeInteger(currentBalance) ||
                            currentBalance < 0
                        ) {
                            throw new Error("INVALID_POINTS_BALANCE");
                        }


                        // Check sufficient points.
                        if (currentBalance < requiredPoints) {
                            throw new Error("INSUFFICIENT_POINTS");
                        }


                        // =====================================
                        // CHECK DUPLICATE CLAIMS
                        // =====================================

                        const duplicateQuery = claimsCollection
                            .where(
                                "claimant_user_id",
                                "==",
                                claimantUserId
                            )
                            .where(
                                "item_type",
                                "==",
                                itemType
                            )
                            .where(
                                "item_id",
                                "==",
                                itemId
                            )
                            .limit(1);

                        const duplicateSnapshot =
                            await transaction.get(duplicateQuery);

                        if (!duplicateSnapshot.empty) {
                            throw new Error("DUPLICATE_CLAIM");
                        }


                        // Check old Found Item claims.
                        if (itemType === "found") {

                            const legacyQuery = claimsCollection
                                .where(
                                    "claimant_user_id",
                                    "==",
                                    claimantUserId
                                )
                                .where(
                                    "found_item_id",
                                    "==",
                                    itemId
                                )
                                .limit(1);

                            const legacySnapshot =
                                await transaction.get(legacyQuery);

                            if (!legacySnapshot.empty) {
                                throw new Error("DUPLICATE_CLAIM");
                            }
                        }


                        // =====================================
                        // GENERATE NUMERIC CLAIM ID
                        // =====================================

                        const lastId = counterDoc.exists
                            ? Number(
                                counterDoc.data().lastId || 2
                            )
                            : 2;

                        const newClaimId = lastId + 1;

                        if (
                            !Number.isSafeInteger(newClaimId) ||
                            newClaimId <= 0
                        ) {
                            throw new Error("INVALID_CLAIM_COUNTER");
                        }


                        const claimRef = claimsCollection.doc(
                            String(newClaimId)
                        );


                        // =====================================
                        // CALCULATE NEW BALANCE
                        // =====================================

                        const newBalance =
                            currentBalance - requiredPoints;


                        // =====================================
                        // WRITE OPERATIONS
                        // ALL TRANSACTION READS ARE COMPLETE
                        // =====================================

                        // Deduct points from user.
                        transaction.update(userRef, {
                            points_balance: newBalance,

                            total_points_spent:
                                FieldValue.increment(requiredPoints)
                        });


                        // Update claim counter.
                        transaction.set(counterRef, {
                            lastId: newClaimId
                        });


                        // Create claim.
                        const claimData = {

                            id: newClaimId,

                            item_type: itemType,
                            item_id: itemId,

                            // Legacy compatibility for Found Items.
                            found_item_id:
                                itemType === "found"
                                    ? itemId
                                    : null,

                            claimant_user_id: claimantUserId,

                            message,

                            // Proof files for admin verification.
                            proof_photo: uploadedProof.photo,
                            proof_document: uploadedProof.document,

                            // Lowercase for admin.js compatibility.
                            status: "pending",

                            points_deducted: requiredPoints,
                            points_refunded: 0,

                            created_at: FieldValue.serverTimestamp()
                        };


                        transaction.set(claimRef, claimData);


                        // Record point deduction.
                        const pointTransactionRef =
                            pointTransactionsCollection.doc();

                        transaction.set(pointTransactionRef, {
                            user_id: claimantUserId,

                            type: "claim_deduction",

                            amount: requiredPoints,

                            item_type: itemType,
                            item_id: itemId,

                            claim_id: newClaimId,

                            created_at: FieldValue.serverTimestamp()
                        });


                        return {
                            claim: {
                                ...claimData,
                                created_at: new Date().toISOString()
                            },

                            points_balance: newBalance
                        };
                    }
                );


                return res.status(201).json({
                    message: "Claim submitted successfully!",

                    claim: result.claim,

                    points_balance: result.points_balance
                });


            } catch (error) {

                console.error("Create claim error:", error);


                // Remove uploaded proof if claim creation fails.
                await deleteUploadedProof(uploadedProof);


                const errors = {

                    USER_NOT_FOUND: [
                        404,
                        "User not found."
                    ],

                    ITEM_NOT_FOUND: [
                        404,
                        "Item not found."
                    ],

                    OWN_ITEM: [
                        400,
                        "You cannot claim your own item."
                    ],

                    ITEM_NOT_AVAILABLE: [
                        400,
                        "This item is no longer available for claiming."
                    ],

                    INVALID_ITEM_POINTS: [
                        400,
                        "This item does not have a valid claim point cost."
                    ],

                    INVALID_POINTS_BALANCE: [
                        400,
                        "Your points balance is invalid. Contact the administrator."
                    ],

                    INSUFFICIENT_POINTS: [
                        400,
                        "You do not have enough points to claim this item."
                    ],

                    DUPLICATE_CLAIM: [
                        409,
                        "You have already submitted a claim for this item."
                    ],

                    INVALID_CLAIM_COUNTER: [
                        500,
                        "Could not generate a claim ID."
                    ]
                };


                const knownError = errors[error.message];

                if (knownError) {
                    return res.status(knownError[0]).json({
                        message: knownError[1]
                    });
                }


                return res.status(500).json({
                    message: "Server error while submitting claim."
                });
            }
        });
    }
);


// =====================================
// GET CLAIMS FOR AN ITEM
// ITEM OWNER CAN VIEW CLAIMS
// =====================================

// Legacy route for Found Items.
router.get(
    "/item/:foundItemId",
    authMiddleware,
    async (req, res) => {

        req.params.itemType = "found";
        req.params.itemId = req.params.foundItemId;

        return getClaimsForItem(req, res);
    }
);


// New route for Lost and Found Items.
router.get(
    "/item/:itemType/:itemId",
    authMiddleware,
    async (req, res) => {
        return getClaimsForItem(req, res);
    }
);


// =====================================
// GET CLAIMS FOR ITEM HELPER
// =====================================

async function getClaimsForItem(req, res) {

    try {

        const userId = Number(req.user.id);

        const itemType = getValidItemType(
            req.params.itemType
        );

        const itemId = Number(req.params.itemId);


        if (
            !itemType ||
            !Number.isSafeInteger(itemId) ||
            itemId <= 0
        ) {
            return res.status(400).json({
                message: "Invalid item information."
            });
        }


        const itemDoc = await db
            .collection(getItemCollection(itemType))
            .doc(String(itemId))
            .get();


        // Only the item owner can view its claims.
        if (
            !itemDoc.exists ||
            Number(itemDoc.data().user_id) !== userId
        ) {
            return res.status(403).json({
                message: "You cannot view claims for this item."
            });
        }


        // Get new-format claims.
        const claimsSnapshot = await claimsCollection
            .where("item_type", "==", itemType)
            .where("item_id", "==", itemId)
            .get();


        const claimsMap = new Map();

        claimsSnapshot.docs.forEach((doc) => {

            claimsMap.set(doc.id, {
                ...doc.data(),
                id: doc.data().id ?? Number(doc.id)
            });

        });


        // Include legacy Found Item claims.
        if (itemType === "found") {

            const legacySnapshot = await claimsCollection
                .where("found_item_id", "==", itemId)
                .get();

            legacySnapshot.docs.forEach((doc) => {

                if (!claimsMap.has(doc.id)) {

                    claimsMap.set(doc.id, {
                        ...doc.data(),

                        id: doc.data().id ?? Number(doc.id),

                        item_type: "found",
                        item_id: itemId
                    });
                }
            });
        }


        const claims = [...claimsMap.values()];


        // Get claimant information.
        const results = await Promise.all(

            claims.map(async (claim) => {

                const userDoc = await usersCollection
                    .doc(String(claim.claimant_user_id))
                    .get();

                const claimant = userDoc.exists
                    ? userDoc.data()
                    : {};


                return normalizeData({
                    ...claim,

                    claimant_name:
                        claimant.name || "Unknown user",

                    claimant_email:
                        claimant.email || null
                });
            })
        );


        // Sort newest claims first.
        results.sort(
            (a, b) => Number(b.id) - Number(a.id)
        );


        return res.status(200).json(results);


    } catch (error) {

        console.error("Get claims error:", error);

        return res.status(500).json({
            message: "Server error while retrieving claims."
        });
    }
}


// =====================================
// IMPORTANT
// ITEM OWNERS CANNOT APPROVE OR REJECT
// CLAIMS ARE REVIEWED THROUGH ADMIN ROUTES
// =====================================

// The old PUT /:id/status owner-review route
// has intentionally been removed.


// =====================================
// EXPORT ROUTER
// =====================================

module.exports = router;