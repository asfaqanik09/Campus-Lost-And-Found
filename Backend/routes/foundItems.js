
const express = require("express");
const router = express.Router();

const { db } = require("../config/firebase");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");

const authMiddleware = require("../middleware/authMiddleware");
const upload = require("../middleware/upload");
const cloudinary = require("../config/cloudinary");
const streamifier = require("streamifier");

// =====================================
// HELPER: NORMALIZE FIRESTORE DATA
// =====================================

function normalizeData(data) {
    if (data instanceof Timestamp) {
        return data.toDate().toISOString();
    }

    if (Array.isArray(data)) {
        return data.map(normalizeData);
    }

    if (data && typeof data === "object") {
        const normalized = {};

        for (const key of Object.keys(data)) {
            normalized[key] = normalizeData(data[key]);
        }

        return normalized;
    }

    return data;
}

// =====================================
// HELPER: UPLOAD IMAGE TO CLOUDINARY
// =====================================

function uploadToCloudinary(fileBuffer) {
    return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
            {
                folder: "campus-lost-found/found-items",
                resource_type: "image"
            },
            (error, result) => {
                if (error) return reject(error);
                resolve(result);
            }
        );

        streamifier.createReadStream(fileBuffer).pipe(stream);
    });
}

// =====================================
// HELPER: GENERATE NEXT FOUND ITEM ID
// =====================================

async function generateNextFoundItemId() {
    const counterRef = db.collection("counters").doc("foundItems");

    return db.runTransaction(async (transaction) => {
        const counterDoc = await transaction.get(counterRef);

        // Existing migrated found-item IDs are 1 through 7.
        const lastId = counterDoc.exists
            ? counterDoc.data().lastId
            : 7;

        const nextId = Number(lastId) + 1;

        transaction.set(counterRef, {
            lastId: nextId
        });

        return nextId;
    });
}

// =====================================
// GET ALL APPROVED FOUND ITEMS
// =====================================

router.get("/", async (req, res) => {
    try {
        const { search, category, location } = req.query;

        const snapshot = await db
            .collection("foundItems")
            .where("approval_status", "==", "approved")
            .get();

        let items = snapshot.docs.map(doc =>
            normalizeData(doc.data())
        );

        // Search by item name.
        if (search) {
            const searchText = String(search).toLowerCase();

            items = items.filter(item =>
                String(item.item_name || "")
                    .toLowerCase()
                    .includes(searchText)
            );
        }

        // Filter by category.
        if (category) {
            items = items.filter(item =>
                item.category === category
            );
        }

        // Filter by location.
        if (location) {
            const locationText = String(location).toLowerCase();

            items = items.filter(item =>
                String(item.location || "")
                    .toLowerCase()
                    .includes(locationText)
            );
        }

        // Newest item first.
        items.sort((a, b) => Number(b.id) - Number(a.id));

        return res.status(200).json(items);

    } catch (error) {
        console.error("Get found items error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// GET ONE APPROVED FOUND ITEM
// =====================================

router.get("/:id", async (req, res) => {
    try {
        const id = req.params.id;

        const itemDoc = await db
            .collection("foundItems")
            .doc(String(id))
            .get();

        if (!itemDoc.exists) {
            return res.status(404).json({
                message: "Found item not found"
            });
        }

        const item = normalizeData(itemDoc.data());

        if (item.approval_status !== "approved") {
            return res.status(404).json({
                message: "Found item not found"
            });
        }

        return res.status(200).json(item);

    } catch (error) {
        console.error("Get found item error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// POST - CREATE FOUND ITEM
// NEW REPORTS REQUIRE ADMIN APPROVAL
// =====================================

router.post(
    "/",
    authMiddleware,
    upload.single("image"),
    async (req, res) => {
        try {
            const {
                itemName,
                category,
                description,
                location,
                date
            } = req.body;

            const userId = req.user.id;

            // Validate required fields.
            if (
                !itemName?.trim() ||
                !category?.trim() ||
                !description?.trim() ||
                !location?.trim() ||
                !date
            ) {
                return res.status(400).json({
                    message: "Please provide all required fields"
                });
            }

            let imageUrl = null;

            // Upload image to Cloudinary if provided.
            if (req.file) {
                try {
                    const uploadedImage = await uploadToCloudinary(
                        req.file.buffer
                    );

                    imageUrl = uploadedImage.secure_url;

                } catch (uploadError) {
                    console.error("Cloudinary upload error:", uploadError);

                    return res.status(500).json({
                        message: "Could not upload item image. Please try again."
                    });
                }
            }

            const newId = await generateNextFoundItemId();

            const approvalStatus = "pending";

            const itemData = {
                id: newId,
                user_id: userId,
                item_name: itemName.trim(),
                category: category.trim(),
                description: description.trim(),
                location: location.trim(),
                date: date,
                status: "Found",
                image: imageUrl,
                approval_status: approvalStatus,
                rejection_reason: null,
                reviewed_at: null,
                created_at: FieldValue.serverTimestamp()
            };

            await db.collection("foundItems")
                .doc(String(newId))
                .set(itemData);

            return res.status(201).json({
                message: "Found item submitted successfully! Waiting for admin approval.",
                item: {
                    ...itemData,
                    created_at: new Date().toISOString()
                }
            });

        } catch (error) {
            console.error("Create found item error:", error);

            return res.status(500).json({
                message: "Server error"
            });
        }
    }
);

// =====================================
// PUT - UPDATE FOUND ITEM
// =====================================

router.put("/:id", authMiddleware, async (req, res) => {
    try {
        const id = req.params.id;
        const userId = req.user.id;

        const {
            itemName,
            category,
            description,
            location,
            date
        } = req.body;

        if (
            !itemName?.trim() ||
            !category?.trim() ||
            !location?.trim() ||
            !date
        ) {
            return res.status(400).json({
                message: "Please provide all required fields"
            });
        }

        // Description is optional for compatibility with existing edit forms.
        if (
            description !== undefined &&
            !description.trim()
        ) {
            return res.status(400).json({
                message: "Description cannot be empty"
            });
        }

        const itemRef = db.collection("foundItems").doc(String(id));

        const itemDoc = await itemRef.get();

        if (!itemDoc.exists) {
            return res.status(404).json({
                message: "Found item not found or you cannot edit this item"
            });
        }

        const item = itemDoc.data();

        if (String(item.user_id) !== String(userId)) {
            return res.status(404).json({
                message: "Found item not found or you cannot edit this item"
            });
        }

        const updateData = {
            item_name: itemName.trim(),
            category: category.trim(),
            location: location.trim(),
            date: date
        };

        if (description !== undefined) {
            updateData.description = description.trim();
        }

        await itemRef.update(updateData);

        return res.status(200).json({
            message: "Found item updated successfully!"
        });

    } catch (error) {
        console.error("Update found item error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// DELETE FOUND ITEM AND RELATED CLAIMS
// =====================================

router.delete("/:id", authMiddleware, async (req, res) => {
    try {
        const id = req.params.id;
        const userId = req.user.id;

        const itemRef = db.collection("foundItems").doc(String(id));

        const itemDoc = await itemRef.get();

        if (!itemDoc.exists) {
            return res.status(404).json({
                message: "Found item not found or you cannot delete this item"
            });
        }

        const item = itemDoc.data();

        if (String(item.user_id) !== String(userId)) {
            return res.status(404).json({
                message: "Found item not found or you cannot delete this item"
            });
        }

        // Find all claims associated with this found item.
        const claimsSnapshot = await db
            .collection("claims")
            .where("found_item_id", "==", Number(id))
            .get();

        // Delete claims and the found item in batches.
        const documentsToDelete = [
            ...claimsSnapshot.docs.map(doc => doc.ref),
            itemRef
        ];

        const batchSize = 450;

        for (let i = 0; i < documentsToDelete.length; i += batchSize) {
            const batch = db.batch();

            const currentDocuments = documentsToDelete.slice(
                i,
                i + batchSize
            );

            for (const documentRef of currentDocuments) {
                batch.delete(documentRef);
            }

            await batch.commit();
        }

        return res.status(200).json({
            message: "Found item and related claims deleted successfully!"
        });

    } catch (error) {
        console.error("Delete found item error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// EXPORT ROUTER
// =====================================

module.exports = router;
