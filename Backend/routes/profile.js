
const express = require("express");
const router = express.Router();

const { db } = require("../config/firebase");
const { Timestamp } = require("firebase-admin/firestore");

const bcrypt = require("bcryptjs");
const authMiddleware = require("../middleware/authMiddleware");
const upload = require("../middleware/upload");
const cloudinary = require("../config/cloudinary");
const streamifier = require("streamifier");

const path = require("path");
const fs = require("fs");

// =====================================
// LEGACY LOCAL PROFILE IMAGE DIRECTORY
// =====================================

const profileImageDirectory = path.join(
    __dirname,
    "../uploads/profile-images"
);

if (!fs.existsSync(profileImageDirectory)) {
    fs.mkdirSync(profileImageDirectory, { recursive: true });
}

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
// UPLOAD IMAGE TO CLOUDINARY
// =====================================

function uploadToCloudinary(fileBuffer) {
    return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
            {
                folder: "campus-lost-found/profile-images",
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
// DELETE CLOUDINARY IMAGE
// =====================================

async function deleteCloudinaryImage(publicId) {
    if (!publicId) return;

    try {
        await cloudinary.uploader.destroy(publicId, {
            resource_type: "image"
        });
    } catch (error) {
        console.error(
            "Could not delete Cloudinary profile image:",
            error
        );
    }
}

// =====================================
// DELETE LEGACY LOCAL PROFILE IMAGE
// =====================================

function deleteOldLocalProfileImage(filename) {
    if (!filename) return;

    const safeFilename = path.basename(filename);

    if (safeFilename !== filename) return;

    const imagePath = path.join(
        profileImageDirectory,
        safeFilename
    );

    if (fs.existsSync(imagePath)) {
        fs.unlink(imagePath, (error) => {
            if (error) {
                console.error(
                    "Could not delete old local profile image:",
                    error
                );
            }
        });
    }
}

// =====================================
// DELETE OLD PROFILE IMAGE
// =====================================

async function deleteOldProfileImage(image, publicId) {
    if (publicId) {
        await deleteCloudinaryImage(publicId);
        return;
    }

    if (image && !/^https?:\/\//i.test(image)) {
        deleteOldLocalProfileImage(image);
    }
}

// =====================================
// ALL PROFILE ROUTES REQUIRE LOGIN
// =====================================

router.use(authMiddleware);

// =====================================
// GET MY PROFILE
// =====================================

router.get("/", async (req, res) => {
    try {
        const userId = req.user.id;

        const userDoc = await db
            .collection("users")
            .doc(String(userId))
            .get();

        if (!userDoc.exists) {
            return res.status(404).json({
                message: "User profile not found"
            });
        }

        const user = userDoc.data();

        // Never return the password hash.
        const {
            password,
            ...safeUser
        } = user;

        let profileImageUrl = null;

        if (user.profile_image) {
            if (/^https?:\/\//i.test(user.profile_image)) {
                profileImageUrl = user.profile_image;
            } else {
                profileImageUrl =
                    "/uploads/profile-images/" +
                    encodeURIComponent(user.profile_image);
            }
        }

        return res.status(200).json({
            ...normalizeData(safeUser),
            profile_image_url: profileImageUrl
        });

    } catch (error) {
        console.error("Get profile error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// UPDATE MY PROFILE INFORMATION
// =====================================

router.put("/", async (req, res) => {
    try {
        const userId = req.user.id;

        const {
            name,
            phone,
            department,
            student_id,
            bio
        } = req.body || {};

        if (typeof name !== "string" || !name.trim()) {
            return res.status(400).json({
                message: "Name is required."
            });
        }

        const cleanName = name.trim();
        const cleanPhone = typeof phone === "string" ? phone.trim() : "";
        const cleanDepartment =
            typeof department === "string" ? department.trim() : "";
        const cleanStudentId =
            typeof student_id === "string" ? student_id.trim() : "";
        const cleanBio = typeof bio === "string" ? bio.trim() : "";

        if (cleanName.length < 2 || cleanName.length > 100) {
            return res.status(400).json({
                message: "Name must contain between 2 and 100 characters."
            });
        }

        if (cleanPhone.length > 20) {
            return res.status(400).json({
                message: "Phone number cannot exceed 20 characters."
            });
        }

        if (cleanDepartment.length > 100) {
            return res.status(400).json({
                message: "Department cannot exceed 100 characters."
            });
        }

        if (cleanStudentId.length > 50) {
            return res.status(400).json({
                message: "Student ID cannot exceed 50 characters."
            });
        }

        if (cleanBio.length > 1000) {
            return res.status(400).json({
                message: "Bio cannot exceed 1000 characters."
            });
        }

        const userRef = db.collection("users").doc(String(userId));
        const userDoc = await userRef.get();

        if (!userDoc.exists) {
            return res.status(404).json({
                message: "User not found."
            });
        }

        await userRef.update({
            name: cleanName,
            phone: cleanPhone || null,
            department: cleanDepartment || null,
            student_id: cleanStudentId || null,
            bio: cleanBio || null
        });

        return res.status(200).json({
            message: "Profile updated successfully!",
            name: cleanName,
            phone: cleanPhone,
            department: cleanDepartment,
            student_id: cleanStudentId,
            bio: cleanBio
        });

    } catch (error) {
        console.error("Update profile error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// UPLOAD OR CHANGE PROFILE PHOTO
// CLOUDINARY STORAGE
// =====================================

router.post("/photo", (req, res) => {
    upload.single("profileImage")(req, res, async (uploadError) => {
        if (uploadError) {
            return res.status(400).json({
                message: uploadError.message
            });
        }

        if (!req.file) {
            return res.status(400).json({
                message: "Please select a profile photo."
            });
        }

        const userId = req.user.id;

        try {
            const uploadedImage = await uploadToCloudinary(req.file.buffer);

            const newImageUrl = uploadedImage.secure_url;
            const newPublicId = uploadedImage.public_id;

            const userRef = db.collection("users").doc(String(userId));
            const userDoc = await userRef.get();

            if (!userDoc.exists) {
                await deleteCloudinaryImage(newPublicId);

                return res.status(404).json({
                    message: "User not found."
                });
            }

            const user = userDoc.data();

            const oldImage = user.profile_image;
            const oldPublicId = user.profile_image_public_id;

            try {
                await userRef.update({
                    profile_image: newImageUrl,
                    profile_image_public_id: newPublicId
                });
            } catch (updateError) {
                await deleteCloudinaryImage(newPublicId);
                throw updateError;
            }

            if (oldImage && oldImage !== newImageUrl) {
                await deleteOldProfileImage(oldImage, oldPublicId);
            }

            return res.status(200).json({
                message: "Profile photo uploaded successfully!",
                profile_image: newImageUrl,
                profile_image_url: newImageUrl
            });

        } catch (error) {
            console.error("Cloudinary profile upload error:", error);

            return res.status(500).json({
                message: "Could not upload profile photo. Please try again."
            });
        }
    });
});

// =====================================
// REMOVE PROFILE PHOTO
// =====================================

router.delete("/photo", async (req, res) => {
    try {
        const userId = req.user.id;

        const userRef = db.collection("users").doc(String(userId));
        const userDoc = await userRef.get();

        if (!userDoc.exists) {
            return res.status(404).json({
                message: "User not found."
            });
        }

        const user = userDoc.data();

        const oldImage = user.profile_image;
        const oldPublicId = user.profile_image_public_id;

        if (!oldImage) {
            return res.status(400).json({
                message: "You do not have a profile photo."
            });
        }

        await userRef.update({
            profile_image: null,
            profile_image_public_id: null
        });

        await deleteOldProfileImage(oldImage, oldPublicId);

        return res.status(200).json({
            message: "Profile photo removed successfully!"
        });

    } catch (error) {
        console.error("Remove profile photo error:", error);

        return res.status(500).json({
            message: "Could not remove profile photo."
        });
    }
});

// =====================================
// GET MY LOST ITEMS
// =====================================

router.get("/lost-items", async (req, res) => {
    try {
        const userId = req.user.id;

        const snapshot = await db
            .collection("lostItems")
            .where("user_id", "==", Number(userId))
            .get();

        const results = snapshot.docs.map(doc =>
            normalizeData(doc.data())
        );

        results.sort((a, b) => Number(b.id) - Number(a.id));

        return res.status(200).json(results);

    } catch (error) {
        console.error("Get my lost items error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// GET MY FOUND ITEMS
// =====================================

router.get("/found-items", async (req, res) => {
    try {
        const userId = req.user.id;

        const snapshot = await db
            .collection("foundItems")
            .where("user_id", "==", Number(userId))
            .get();

        const results = snapshot.docs.map(doc =>
            normalizeData(doc.data())
        );

        results.sort((a, b) => Number(b.id) - Number(a.id));

        return res.status(200).json(results);

    } catch (error) {
        console.error("Get my found items error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// GET MY SUBMITTED CLAIMS
// SUPPORTS LOST AND FOUND ITEMS
// =====================================

router.get("/claims", async (req, res) => {
    try {
        const userId = Number(req.user.id);

        const claimsSnapshot = await db
            .collection("claims")
            .where("claimant_user_id", "==", userId)
            .get();

        const results = await Promise.all(
            claimsSnapshot.docs.map(async (claimDoc) => {
                const claim = claimDoc.data();

                // Support new claims and legacy Found Item claims.
                const itemType =
                    claim.item_type === "lost" ? "lost" : "found";

                const itemId = Number(
                    claim.item_id || claim.found_item_id
                );

                const collectionName =
                    itemType === "lost" ? "lostItems" : "foundItems";

                const itemDoc = await db
                    .collection(collectionName)
                    .doc(String(itemId))
                    .get();

                const item = itemDoc.exists
                    ? itemDoc.data()
                    : {};

                return {
                    id: claim.id || Number(claimDoc.id),

                    item_type: itemType,
                    item_id: itemId,

                    // Keep the old field for compatibility.
                    found_item_id:
                        itemType === "found" ? itemId : null,

                    message: claim.message || null,
                    status: claim.status || "Pending",

                    points_deducted:
                        Number(claim.points_deducted || 0),

                    points_refunded:
                        Boolean(claim.points_refunded),

                    created_at: normalizeData(claim.created_at),

                    item_name: item.item_name || null,
                    category: item.category || null,
                    location: item.location || null,
                    date: normalizeData(item.date) || null,
                    image: item.image || null
                };
            })
        );

        results.sort(
            (a, b) => Number(b.id) - Number(a.id)
        );

        return res.status(200).json(results);

    } catch (error) {
        console.error("Get my claims error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// CHANGE ACCOUNT PASSWORD
// =====================================

router.put("/change-password", async (req, res) => {
    try {
        const userId = req.user.id;

        const {
            currentPassword,
            newPassword,
            confirmPassword
        } = req.body || {};

        if (
            typeof currentPassword !== "string" ||
            typeof newPassword !== "string" ||
            typeof confirmPassword !== "string" ||
            !currentPassword ||
            !newPassword ||
            !confirmPassword
        ) {
            return res.status(400).json({
                message: "Please fill in all password fields."
            });
        }

        if (newPassword.length < 8) {
            return res.status(400).json({
                message: "New password must be at least 8 characters long."
            });
        }

        if (newPassword.length > 72) {
            return res.status(400).json({
                message: "New password cannot exceed 72 characters."
            });
        }

        if (newPassword !== confirmPassword) {
            return res.status(400).json({
                message: "New password and confirmation do not match."
            });
        }

        if (currentPassword === newPassword) {
            return res.status(400).json({
                message: "Your new password must be different from your current password."
            });
        }

        const userRef = db.collection("users").doc(String(userId));
        const userDoc = await userRef.get();

        if (!userDoc.exists) {
            return res.status(404).json({
                message: "User not found."
            });
        }

        const user = userDoc.data();
        const storedPassword = user.password;

        const isPasswordCorrect = await bcrypt.compare(
            currentPassword,
            storedPassword
        );

        if (!isPasswordCorrect) {
            return res.status(401).json({
                message: "Your current password is incorrect."
            });
        }

        const hashedPassword = await bcrypt.hash(newPassword, 10);

        await userRef.update({
            password: hashedPassword
        });

        return res.status(200).json({
            message: "Password changed successfully!"
        });

    } catch (error) {
        console.error("Change password error:", error);

        return res.status(500).json({
            message: "Could not update your password."
        });
    }
});

// =====================================
// EXPORT ROUTER
// =====================================

module.exports = router;
