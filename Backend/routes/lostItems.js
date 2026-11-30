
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
                folder: "campus-lost-found/lost-items",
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
// HELPER: GENERATE NEXT ITEM ID
// =====================================

async function generateNextLostItemId() {
    const counterRef = db.collection("counters").doc("lostItems");

    return db.runTransaction(async (transaction) => {
        const counterDoc = await transaction.get(counterRef);

        // Existing migrated lost-item IDs are 1 through 11.
        const lastId = counterDoc.exists
            ? counterDoc.data().lastId
            : 11;

        const nextId = Number(lastId) + 1;

        transaction.set(counterRef, {
            lastId: nextId
        });

        return nextId;
    });
}

// =====================================
// GET ALL APPROVED LOST ITEMS
// =====================================

router.get("/", async (req, res) => {
    try {
        const { search, category, location } = req.query;

        const snapshot = await db
            .collection("lostItems")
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
        console.error("Get lost items error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// GET ONE APPROVED LOST ITEM
// =====================================

router.get("/:id", async (req, res) => {
    try {
        const id = req.params.id;

        const itemDoc = await db
            .collection("lostItems")
            .doc(String(id))
            .get();

        if (!itemDoc.exists) {
            return res.status(404).json({
                message: "Lost item not found"
            });
        }

        const item = normalizeData(itemDoc.data());

        if (item.approval_status !== "approved") {
            return res.status(404).json({
                message: "Lost item not found"
            });
        }

        return res.status(200).json(item);

    } catch (error) {
        console.error("Get lost item error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// POST - CREATE LOST ITEM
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
                location,
                date,
                description,
                contactEmail,
                contactPhone
            } = req.body;

            const userId = req.user.id;

            // Validate all required fields.
            if (
                !itemName?.trim() ||
                !category?.trim() ||
                !location?.trim() ||
                !date ||
                !description?.trim()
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

            const newId = await generateNextLostItemId();

            const approvalStatus = "pending";

            const itemData = {
                id: newId,
                user_id: userId,
                item_name: itemName.trim(),
                category: category.trim(),
                location: location.trim(),
                date: date,
                status: "Lost",
                image: imageUrl,
                description: description.trim(),
                contact_email: contactEmail || null,
                contact_phone: contactPhone || null,
                approval_status: approvalStatus,
                rejection_reason: null,
                reviewed_at: null,
                created_at: FieldValue.serverTimestamp()
            };

            await db.collection("lostItems")
                .doc(String(newId))
                .set(itemData);

            return res.status(201).json({
                message: "Lost item submitted successfully! Waiting for admin approval.",
                item: {
                    ...itemData,
                    created_at: new Date().toISOString()
                }
            });

        } catch (error) {
            console.error("Create lost item error:", error);

            return res.status(500).json({
                message: "Server error"
            });
        }
    }
);

// =====================================
// PUT - UPDATE LOST ITEM
// =====================================

router.put("/:id", authMiddleware, async (req, res) => {
    try {
        const id = req.params.id;
        const userId = req.user.id;

        const {
            itemName,
            category,
            location,
            date,
            description,
            contactEmail,
            contactPhone
        } = req.body;

        if (!itemName || !category || !location || !date) {
            return res.status(400).json({
                message: "Please provide all required fields"
            });
        }

        const itemRef = db.collection("lostItems").doc(String(id));

        const itemDoc = await itemRef.get();

        if (!itemDoc.exists) {
            return res.status(404).json({
                message: "Lost item not found or you cannot edit this item"
            });
        }

        const item = itemDoc.data();

        if (String(item.user_id) !== String(userId)) {
            return res.status(404).json({
                message: "Lost item not found or you cannot edit this item"
            });
        }

        await itemRef.update({
            item_name: itemName,
            category: category,
            location: location,
            date: date,
            description: description || null,
            contact_email: contactEmail || null,
            contact_phone: contactPhone || null
        });

        return res.status(200).json({
            message: "Lost item updated successfully!"
        });

    } catch (error) {
        console.error("Update lost item error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// DELETE LOST ITEM
// =====================================

router.delete("/:id", authMiddleware, async (req, res) => {
    try {
        const id = req.params.id;
        const userId = req.user.id;

        const itemRef = db.collection("lostItems").doc(String(id));

        const itemDoc = await itemRef.get();

        if (!itemDoc.exists) {
            return res.status(404).json({
                message: "Lost item not found or you cannot delete this item"
            });
        }

        const item = itemDoc.data();

        if (String(item.user_id) !== String(userId)) {
            return res.status(404).json({
                message: "Lost item not found or you cannot delete this item"
            });
        }

        await itemRef.delete();

        return res.status(200).json({
            message: "Lost item deleted successfully!"
        });

    } catch (error) {
        console.error("Delete lost item error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// EXPORT ROUTER
// =====================================

module.exports = router;
