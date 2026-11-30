
const express = require("express");
const router = express.Router();

const { db } = require("../config/firebase");
const { FieldValue } = require("firebase-admin/firestore");

const authMiddleware = require("../middleware/authMiddleware");
const adminMiddleware = require("../middleware/adminMiddleware");

// =====================================
// ADMIN AUTHENTICATION
// ALL ROUTES REQUIRE ADMIN ACCESS
// =====================================

router.use(authMiddleware, adminMiddleware);

const usersCollection = db.collection("users");
const lostCollection = db.collection("lostItems");
const foundCollection = db.collection("foundItems");
const claimsCollection = db.collection("claims");

// =====================================
// HELPER FUNCTIONS
// =====================================

function normalizeData(value) {
    if (value === null || value === undefined) {
        return value;
    }

    if (value && typeof value.toDate === "function") {
        return value.toDate().toISOString();
    }

    if (value instanceof Date) {
        return value.toISOString();
    }

    if (Array.isArray(value)) {
        return value.map(normalizeData);
    }

    if (typeof value === "object") {
        const normalized = {};

        for (const key of Object.keys(value)) {
            normalized[key] = normalizeData(value[key]);
        }

        return normalized;
    }

    return value;
}

function sortByIdDescending(items) {
    return items.sort((a, b) => Number(b.id) - Number(a.id));
}

async function getCollectionData(collection) {
    const snapshot = await collection.get();

    return snapshot.docs.map((doc) => ({
        ...doc.data(),
        id: doc.data().id ?? Number(doc.id)
    }));
}

function getDhakaDateKey(date) {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Dhaka",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(date);
}

function getDhakaMidnight(date) {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Dhaka",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(date);

    const values = {};

    for (const part of parts) {
        values[part.type] = part.value;
    }

    // Bangladesh uses UTC+6.
    return new Date(
        Date.UTC(
            Number(values.year),
            Number(values.month) - 1,
            Number(values.day)
        ) - 6 * 60 * 60 * 1000
    );
}

function getDateValue(value) {
    if (!value) return null;

    if (typeof value.toDate === "function") {
        return value.toDate();
    }

    const date = value instanceof Date ? value : new Date(value);

    return Number.isNaN(date.getTime()) ? null : date;
}

function isBetween(date, start, end) {
    const value = getDateValue(date);

    return value &&
        value >= start &&
        value < end;
}

async function getItemsWithUsers(collection) {
    const [items, users] = await Promise.all([
        getCollectionData(collection),
        getCollectionData(usersCollection)
    ]);

    const usersById = new Map(
        users.map((user) => [String(user.id), user])
    );

    return sortByIdDescending(
        items.map((item) => {
            const user = usersById.get(String(item.user_id));

            return normalizeData({
                ...item,
                user_name: user?.name || "Unknown user",
                user_email: user?.email || null
            });
        })
    );
}

function sendServerError(res, message, error) {
    console.error(message, error);

    return res.status(500).json({
        message
    });
}

// =====================================
// GET ALL USERS
// =====================================

router.get("/users", async (req, res) => {
    try {
        const users = await getCollectionData(usersCollection);

        const result = sortByIdDescending(users).map((user) => {
            const {
                password,
                passwordHash,
                ...safeUser
            } = user;

            return normalizeData(safeUser);
        });

        return res.status(200).json(result);
    } catch (error) {
        return sendServerError(res, "Failed to retrieve users", error);
    }
});

// =====================================
// ADMIN GIVES POINTS TO A USER
// =====================================

router.patch("/users/:id/give-points", async (req, res) => {
    try {
        const userId = Number(req.params.id);
        const points = Number(req.body?.points);

        const reason = String(
            req.body?.reason || "Points added by admin"
        ).trim().slice(0, 200);

        if (!Number.isSafeInteger(userId) || userId <= 0) {
            return res.status(400).json({
                message: "Invalid user ID."
            });
        }

        if (
            !Number.isSafeInteger(points) ||
            points <= 0 ||
            points > 100000
        ) {
            return res.status(400).json({
                message: "Points must be a positive whole number not exceeding 100000."
            });
        }

        const userRef = usersCollection.doc(String(userId));

        const transactionRef = db
            .collection("pointTransactions")
            .doc();

        const result = await db.runTransaction(async (transaction) => {
            const userDoc = await transaction.get(userRef);

            if (!userDoc.exists) {
                const error = new Error("User not found.");
                error.statusCode = 404;
                throw error;
            }

            const currentBalance = Number(
                userDoc.data().points_balance || 0
            );

            if (
                !Number.isSafeInteger(currentBalance) ||
                currentBalance < 0 ||
                currentBalance + points > Number.MAX_SAFE_INTEGER
            ) {
                const error = new Error("User point balance is invalid.");
                error.statusCode = 400;
                throw error;
            }

            const newBalance = currentBalance + points;

            transaction.update(userRef, {
                points_balance: newBalance,
                total_points_received:
                    FieldValue.increment(points)
            });

            transaction.create(transactionRef, {
                id: transactionRef.id,
                user_id: userId,
                type: "admin_credit",
                points: points,
                reason: reason || "Points added by admin",
                admin_id: Number(req.user.id),
                created_at: FieldValue.serverTimestamp()
            });

            return {
                previous_balance: currentBalance,
                points_added: points,
                new_balance: newBalance
            };
        });

        return res.status(200).json({
            message: "Points added successfully!",
            user_id: userId,
            ...result
        });

    } catch (error) {
        if (error.statusCode) {
            return res.status(error.statusCode).json({
                message: error.message
            });
        }

        return sendServerError(
            res,
            "Failed to add points to user",
            error
        );
    }
});

// =====================================
// GET ALL LOST ITEMS
// =====================================

router.get("/lost-items", async (req, res) => {
    try {
        const items = await getItemsWithUsers(lostCollection);

        return res.status(200).json(items);
    } catch (error) {
        return sendServerError(res, "Failed to retrieve lost items", error);
    }
});

// =====================================
// GET ALL FOUND ITEMS
// =====================================

router.get("/found-items", async (req, res) => {
    try {
        const items = await getItemsWithUsers(foundCollection);

        return res.status(200).json(items);
    } catch (error) {
        return sendServerError(res, "Failed to retrieve found items", error);
    }
});

// =====================================
// ASSIGN CLAIM POINTS TO LOST OR FOUND ITEMS
// =====================================

router.patch("/items/:itemType/:id/claim-points", async (req, res) => {
    try {
        const { itemType } = req.params;
        const itemId = Number(req.params.id);
        const claimPoints = Number(req.body?.claim_points);

        if (!["lost", "found"].includes(itemType)) {
            return res.status(400).json({
                message: "Item type must be lost or found."
            });
        }

        if (!Number.isSafeInteger(itemId) || itemId <= 0) {
            return res.status(400).json({
                message: "Invalid item ID."
            });
        }

        if (
            !Number.isSafeInteger(claimPoints) ||
            claimPoints <= 0 ||
            claimPoints > 100000
        ) {
            return res.status(400).json({
                message: "Claim points must be a positive whole number not exceeding 100000."
            });
        }

        const collection =
            itemType === "lost" ? lostCollection : foundCollection;

        const itemRef = collection.doc(String(itemId));
        const itemDoc = await itemRef.get();

        if (!itemDoc.exists) {
            return res.status(404).json({
                message: "Item not found."
            });
        }

        await itemRef.update({
            claim_points: claimPoints,
            points_updated_at: FieldValue.serverTimestamp(),
            points_updated_by: Number(req.user.id)
        });

        return res.status(200).json({
            message: "Claim points assigned successfully!",
            item_type: itemType,
            item_id: itemId,
            claim_points: claimPoints
        });

    } catch (error) {
        return sendServerError(res, "Failed to assign claim points", error);
    }
});

// =====================================
// GET PENDING LOST ITEMS
// =====================================

router.get("/pending-lost-items", async (req, res) => {
    try {
        const items = await getItemsWithUsers(lostCollection);

        const pendingItems = items.filter(
            (item) => item.approval_status === "pending"
        );

        return res.status(200).json(pendingItems);
    } catch (error) {
        return sendServerError(
            res,
            "Failed to retrieve pending lost items",
            error
        );
    }
});

// =====================================
// GET PENDING FOUND ITEMS
// =====================================

router.get("/pending-found-items", async (req, res) => {
    try {
        const items = await getItemsWithUsers(foundCollection);

        const pendingItems = items.filter(
            (item) => item.approval_status === "pending"
        );

        return res.status(200).json(pendingItems);
    } catch (error) {
        return sendServerError(
            res,
            "Failed to retrieve pending found items",
            error
        );
    }
});

// =====================================
// APPROVE LOST ITEM
// =====================================

router.patch("/lost-items/:id/approve", async (req, res) => {
    try {
        const itemRef = lostCollection.doc(String(req.params.id));
        const itemDoc = await itemRef.get();

        if (
            !itemDoc.exists ||
            itemDoc.data().approval_status !== "pending"
        ) {
            return res.status(404).json({
                message: "Pending lost item not found"
            });
        }

        await itemRef.update({
            approval_status: "approved",
            rejection_reason: null,
            reviewed_at: FieldValue.serverTimestamp()
        });

        return res.status(200).json({
            message: "Lost item approved successfully!"
        });
    } catch (error) {
        return sendServerError(res, "Failed to approve lost item", error);
    }
});

// =====================================
// APPROVE FOUND ITEM
// =====================================

router.patch("/found-items/:id/approve", async (req, res) => {
    try {
        const itemRef = foundCollection.doc(String(req.params.id));
        const itemDoc = await itemRef.get();

        if (
            !itemDoc.exists ||
            itemDoc.data().approval_status !== "pending"
        ) {
            return res.status(404).json({
                message: "Pending found item not found"
            });
        }

        await itemRef.update({
            approval_status: "approved",
            rejection_reason: null,
            reviewed_at: FieldValue.serverTimestamp()
        });

        return res.status(200).json({
            message: "Found item approved successfully!"
        });
    } catch (error) {
        return sendServerError(res, "Failed to approve found item", error);
    }
});

// =====================================
// REJECT LOST ITEM
// =====================================

router.patch("/lost-items/:id/reject", async (req, res) => {
    try {
        const { reason } = req.body || {};

        const itemRef = lostCollection.doc(String(req.params.id));
        const itemDoc = await itemRef.get();

        if (
            !itemDoc.exists ||
            itemDoc.data().approval_status !== "pending"
        ) {
            return res.status(404).json({
                message: "Pending lost item not found"
            });
        }

        await itemRef.update({
            approval_status: "rejected",
            rejection_reason: reason || null,
            reviewed_at: FieldValue.serverTimestamp()
        });

        return res.status(200).json({
            message: "Lost item rejected successfully!"
        });
    } catch (error) {
        return sendServerError(res, "Failed to reject lost item", error);
    }
});

// =====================================
// REJECT FOUND ITEM
// =====================================

router.patch("/found-items/:id/reject", async (req, res) => {
    try {
        const { reason } = req.body || {};

        const itemRef = foundCollection.doc(String(req.params.id));
        const itemDoc = await itemRef.get();

        if (
            !itemDoc.exists ||
            itemDoc.data().approval_status !== "pending"
        ) {
            return res.status(404).json({
                message: "Pending found item not found"
            });
        }

        await itemRef.update({
            approval_status: "rejected",
            rejection_reason: reason || null,
            reviewed_at: FieldValue.serverTimestamp()
        });

        return res.status(200).json({
            message: "Found item rejected successfully!"
        });
    } catch (error) {
        return sendServerError(res, "Failed to reject found item", error);
    }
});

// =====================================
// GET ALL CLAIMS
// SUPPORTS LOST AND FOUND CLAIMS
// =====================================

router.get("/claims", async (req, res) => {
    try {
        const [claims, users, lostItems, foundItems] = await Promise.all([
            getCollectionData(claimsCollection),
            getCollectionData(usersCollection),
            getCollectionData(lostCollection),
            getCollectionData(foundCollection)
        ]);

        const usersById = new Map(
            users.map(user => [String(user.id), user])
        );

        const lostById = new Map(
            lostItems.map(item => [String(item.id), item])
        );

        const foundById = new Map(
            foundItems.map(item => [String(item.id), item])
        );

        const result = sortByIdDescending(claims).map(claim => {
            const user = usersById.get(
                String(claim.claimant_user_id)
            );

            const itemType = claim.item_type || "found";
            const itemId = claim.item_id ?? claim.found_item_id;

            const item = (
                itemType === "lost" ? lostById : foundById
            ).get(String(itemId));

            return normalizeData({
                ...claim,

                item_type: itemType,
                item_id: itemId ?? null,
                item_name: item?.item_name || null,
                item_category: item?.category || null,
                item_location: item?.location || null,

                claimant_name: user?.name || "Unknown user",
                claimant_email: user?.email || null,

                found_item_name:
                    itemType === "found"
                        ? (item?.item_name || null)
                        : null,

                found_item_category:
                    itemType === "found"
                        ? (item?.category || null)
                        : null,

                found_item_location:
                    itemType === "found"
                        ? (item?.location || null)
                        : null,

                found_item_date:
                    itemType === "found"
                        ? (item?.date || null)
                        : null,

                found_item_image:
                    itemType === "found"
                        ? (item?.image || null)
                        : null
            });
        });

        return res.status(200).json(result);

    } catch (error) {
        return sendServerError(res, "Failed to retrieve claims", error);
    }
});

// =====================================
// ADMIN APPROVE OR REJECT A CLAIM
// APPROVED CLAIMS MARK THE ITEM AS CLAIMED
// REJECTED CLAIMS REFUND DEDUCTED POINTS ONCE
// =====================================

router.patch("/claims/:id/status", async (req, res) => {
    try {
        const claimId = Number(req.params.id);
        const requestedStatus = String(
            req.body?.status || ""
        ).toLowerCase();

        if (!Number.isSafeInteger(claimId) || claimId <= 0) {
            return res.status(400).json({
                message: "Invalid claim ID."
            });
        }

        if (!["approved", "rejected"].includes(requestedStatus)) {
            return res.status(400).json({
                message: "Status must be approved or rejected."
            });
        }

        const claimRef = claimsCollection.doc(String(claimId));

        const result = await db.runTransaction(async (transaction) => {
            // First read the claim.
            const claimDoc = await transaction.get(claimRef);

            if (!claimDoc.exists) {
                const error = new Error("Claim not found.");
                error.statusCode = 404;
                throw error;
            }

            const claim = claimDoc.data();

            if (claim.status !== "pending") {
                const error = new Error(
                    `This claim has already been ${claim.status || "reviewed"}.`
                );

                error.statusCode = 409;
                throw error;
            }

            const claimantId = claim.claimant_user_id;

            let itemRef = null;

            // When approving, find the associated lost or found item.
            if (requestedStatus === "approved") {
                const itemType = claim.item_type || "found";
                const itemId = claim.item_id ?? claim.found_item_id;

                if (
                    !["lost", "found"].includes(itemType) ||
                    itemId === undefined ||
                    itemId === null
                ) {
                    const error = new Error(
                        "The item linked to this claim could not be identified."
                    );

                    error.statusCode = 400;
                    throw error;
                }

                const collection =
                    itemType === "lost"
                        ? lostCollection
                        : foundCollection;

                itemRef = collection.doc(String(itemId));

                const itemDoc = await transaction.get(itemRef);

                if (!itemDoc.exists) {
                    const error = new Error(
                        "The item linked to this claim was not found."
                    );

                    error.statusCode = 404;
                    throw error;
                }

                const item = itemDoc.data();

                if (
                    item.claim_status === "claimed" ||
                    item.claimed === true
                ) {
                    const error = new Error(
                        "This item has already been claimed."
                    );

                    error.statusCode = 409;
                    throw error;
                }
            }

            const userRef = usersCollection.doc(String(claimantId));

            const refundRef = db
                .collection("pointTransactions")
                .doc(`claim_refund_${claimId}`);

            let userDoc = null;
            let refundDoc = null;
            let refundAmount = 0;

            // Rejected claims receive a points refund.
            if (requestedStatus === "rejected") {
                refundAmount = Math.max(
                    0,
                    Number(claim.points_deducted || 0)
                );

                if (refundAmount > 0) {
                    [userDoc, refundDoc] = await Promise.all([
                        transaction.get(userRef),
                        transaction.get(refundRef)
                    ]);

                    if (!userDoc.exists) {
                        const error = new Error(
                            "Claimant account was not found; refund could not be processed."
                        );

                        error.statusCode = 404;
                        throw error;
                    }

                    if (
                        refundDoc.exists ||
                        Number(claim.points_refunded || 0) >= refundAmount
                    ) {
                        refundAmount = 0;
                    }
                }
            }

            const update = {
                status: requestedStatus,
                reviewed_at: FieldValue.serverTimestamp(),
                reviewed_by: Number(req.user.id)
            };

            if (requestedStatus === "rejected") {
                update.points_refunded =
                    Number(claim.points_refunded || 0) + refundAmount;

                update.rejection_reason = req.body?.reason
                    ? String(req.body.reason).trim().slice(0, 500)
                    : null;
            }

            // Update claim status.
            transaction.update(claimRef, update);

            // Mark the related item as claimed.
            // The item stays in Firestore; it is not deleted.
            if (requestedStatus === "approved" && itemRef) {
                transaction.update(itemRef, {
                    claim_status: "claimed",
                    claimed: true,
                    claimed_at: FieldValue.serverTimestamp(),
                    claimed_by: Number(claimantId)
                });
            }

            // Refund points when a claim is rejected.
            if (refundAmount > 0 && userDoc) {
                const currentBalance = Number(
                    userDoc.data().points_balance || 0
                );

                transaction.update(userRef, {
                    points_balance: currentBalance + refundAmount,
                    total_points_refunded:
                        FieldValue.increment(refundAmount)
                });

                transaction.create(refundRef, {
                    id: `claim_refund_${claimId}`,
                    user_id: Number(claimantId),
                    claim_id: claimId,
                    type: "refund",
                    points: refundAmount,
                    reason: "Claim rejected",
                    created_at: FieldValue.serverTimestamp()
                });
            }

            return {
                status: requestedStatus,
                refunded_points: refundAmount
            };
        });

        return res.status(200).json({
            message:
                result.status === "approved"
                    ? "Claim approved successfully! Item marked as claimed."
                    : "Claim rejected successfully!",

            claim_id: claimId,
            status: result.status,
            refunded_points: result.refunded_points
        });

    } catch (error) {
        if (error.statusCode) {
            return res.status(error.statusCode).json({
                message: error.message
            });
        }

        return sendServerError(
            res,
            "Failed to update claim status",
            error
        );
    }
});

// =====================================
// DELETE LOST ITEM AND RELATED CLAIMS
// =====================================

router.delete("/lost-items/:id", async (req, res) => {
    try {
        const itemRef = lostCollection.doc(String(req.params.id));
        const itemDoc = await itemRef.get();

        if (!itemDoc.exists) {
            return res.status(404).json({
                message: "Lost item not found"
            });
        }

        const relatedClaims = await claimsCollection
            .where("item_type", "==", "lost")
            .where("item_id", "==", Number(req.params.id))
            .get();

        const batch = db.batch();

        relatedClaims.docs.forEach(claimDoc => {
            batch.delete(claimDoc.ref);
        });

        batch.delete(itemRef);

        await batch.commit();

        return res.status(200).json({
            message: "Lost item and related claims deleted successfully!"
        });

    } catch (error) {
        return sendServerError(res, "Failed to delete lost item", error);
    }
});

// =====================================
// DELETE FOUND ITEM AND RELATED CLAIMS
// =====================================

router.delete("/found-items/:id", async (req, res) => {
    try {
        const itemRef = foundCollection.doc(String(req.params.id));
        const itemDoc = await itemRef.get();

        if (!itemDoc.exists) {
            return res.status(404).json({
                message: "Found item not found"
            });
        }

        const [legacyClaims, currentClaims] = await Promise.all([
            claimsCollection
                .where("found_item_id", "==", Number(req.params.id))
                .get(),

            claimsCollection
                .where("item_type", "==", "found")
                .where("item_id", "==", Number(req.params.id))
                .get()
        ]);

        const claimMap = new Map();

        [...legacyClaims.docs, ...currentClaims.docs].forEach(doc => {
            claimMap.set(doc.id, doc);
        });

        const claimDocs = [...claimMap.values()];

        for (let i = 0; i < claimDocs.length; i += 450) {
            const batch = db.batch();

            claimDocs.slice(i, i + 450).forEach((claimDoc) => {
                batch.delete(claimDoc.ref);
            });

            await batch.commit();
        }

        await itemRef.delete();

        return res.status(200).json({
            message: "Found item and related claims deleted successfully!"
        });

    } catch (error) {
        return sendServerError(
            res,
            "Failed to delete found item and related claims",
            error
        );
    }
});

// =====================================
// DASHBOARD STATISTICS
// =====================================

router.get("/dashboard-stats", async (req, res) => {
    try {
        const [
            users,
            lostItems,
            foundItems
        ] = await Promise.all([
            getCollectionData(usersCollection),
            getCollectionData(lostCollection),
            getCollectionData(foundCollection)
        ]);

        const now = new Date();
        const todayStart = getDhakaMidnight(now);

        const tomorrowStart = new Date(
            todayStart.getTime() + 24 * 60 * 60 * 1000
        );

        // Monday is the first day of the week.
        const todayKey = getDhakaDateKey(now);

        const weekday = new Date(
            `${todayKey}T00:00:00`
        ).getDay();

        const daysSinceMonday = (weekday + 6) % 7;

        const thisWeekStart = new Date(
            todayStart.getTime() -
            daysSinceMonday * 24 * 60 * 60 * 1000
        );

        const lastWeekStart = new Date(
            thisWeekStart.getTime() -
            7 * 24 * 60 * 60 * 1000
        );

        const usersToday = users.filter((user) =>
            isBetween(user.created_at, todayStart, tomorrowStart)
        ).length;

        const usersThisWeek = users.filter((user) =>
            isBetween(user.created_at, thisWeekStart, tomorrowStart)
        ).length;

        const usersLastWeek = users.filter((user) =>
            isBetween(user.created_at, lastWeekStart, thisWeekStart)
        ).length;

        const countStatus = (items, status) =>
            items.filter(
                (item) => item.approval_status === status
            ).length;

        return res.status(200).json({
            total_users: users.length,
            users_today: usersToday,
            users_this_week: usersThisWeek,
            users_last_week: usersLastWeek,

            total_lost_items: lostItems.length,
            total_found_items: foundItems.length,

            pending_lost_items: countStatus(lostItems, "pending"),
            pending_found_items: countStatus(foundItems, "pending"),

            approved_lost_items: countStatus(lostItems, "approved"),
            approved_found_items: countStatus(foundItems, "approved"),

            rejected_lost_items: countStatus(lostItems, "rejected"),
            rejected_found_items: countStatus(foundItems, "rejected")
        });

    } catch (error) {
        return sendServerError(
            res,
            "Dashboard statistics database error",
            error
        );
    }
});

// =====================================
// WEEKLY USER REGISTRATION STATISTICS
// LAST 7 DAYS INCLUDING TODAY
// =====================================

router.get("/weekly-user-stats", async (req, res) => {
    try {
        const users = await getCollectionData(usersCollection);

        const now = new Date();
        const todayStart = getDhakaMidnight(now);

        const result = [];

        for (let i = 6; i >= 0; i--) {
            const dayStart = new Date(
                todayStart.getTime() -
                i * 24 * 60 * 60 * 1000
            );

            const nextDay = new Date(
                dayStart.getTime() +
                24 * 60 * 60 * 1000
            );

            const registrationDate = getDhakaDateKey(dayStart);

            const totalUsers = users.filter((user) =>
                isBetween(user.created_at, dayStart, nextDay)
            ).length;

            result.push({
                registration_date: registrationDate,
                total_users: totalUsers
            });
        }

        return res.status(200).json(result);

    } catch (error) {
        return sendServerError(
            res,
            "Weekly user statistics database error",
            error
        );
    }
});

// =====================================
// GET RECENT ACTIVITY
// =====================================

router.get("/recent-activity", async (req, res) => {
    try {
        const [
            users,
            lostItems,
            foundItems,
            claims
        ] = await Promise.all([
            getCollectionData(usersCollection),
            getCollectionData(lostCollection),
            getCollectionData(foundCollection),
            getCollectionData(claimsCollection)
        ]);

        const usersById = new Map(
            users.map((user) => [String(user.id), user])
        );

        const foundItemsById = new Map(
            foundItems.map((item) => [String(item.id), item])
        );

        const activities = [];

        // New user registrations.
        users.forEach((user) => {
            if (!user.created_at) return;

            activities.push({
                activity_type: "user_registered",
                title: `New user registered: ${user.name}`,
                description: `${user.name} created an account`,
                activity_date: user.created_at,
                related_id: user.id
            });
        });

        // Lost item submissions and reviews.
        lostItems.forEach((item) => {
            const user = usersById.get(String(item.user_id));
            const userName = user?.name || "Unknown user";

            if (item.created_at) {
                activities.push({
                    activity_type: "lost_item_submitted",
                    title: `Lost item reported: ${item.item_name}`,
                    description: `A lost item was submitted by ${userName}`,
                    activity_date: item.created_at,
                    related_id: item.id
                });
            }

            if (
                ["approved", "rejected"].includes(item.approval_status) &&
                item.reviewed_at
            ) {
                activities.push({
                    activity_type: `lost_item_${item.approval_status}`,
                    title: `Lost item ${item.approval_status}: ${item.item_name}`,
                    description: `A lost item report was ${item.approval_status}`,
                    activity_date: item.reviewed_at,
                    related_id: item.id
                });
            }
        });

        // Found item submissions and reviews.
        foundItems.forEach((item) => {
            const user = usersById.get(String(item.user_id));
            const userName = user?.name || "Unknown user";

            if (item.created_at) {
                activities.push({
                    activity_type: "found_item_submitted",
                    title: `Found item reported: ${item.item_name}`,
                    description: `A found item was submitted by ${userName}`,
                    activity_date: item.created_at,
                    related_id: item.id
                });
            }

            if (
                ["approved", "rejected"].includes(item.approval_status) &&
                item.reviewed_at
            ) {
                activities.push({
                    activity_type: `found_item_${item.approval_status}`,
                    title: `Found item ${item.approval_status}: ${item.item_name}`,
                    description: `A found item report was ${item.approval_status}`,
                    activity_date: item.reviewed_at,
                    related_id: item.id
                });
            }
        });

        // Claim submissions.
        claims.forEach((claim) => {
            const user = usersById.get(
                String(claim.claimant_user_id)
            );

            const foundItem = foundItemsById.get(
                String(claim.found_item_id)
            );

            if (!claim.created_at) return;

            activities.push({
                activity_type: "claim_submitted",
                title: `New claim submitted for: ${
                    foundItem?.item_name || "a found item"
                }`,
                description: `A claim was submitted by ${
                    user?.name || "Unknown user"
                }`,
                activity_date: claim.created_at,
                related_id: claim.id
            });
        });

        const result = activities
            .map((activity) => ({
                ...activity,
                _sortDate: getDateValue(activity.activity_date)
            }))
            .filter((activity) => activity._sortDate)
            .sort((a, b) =>
                b._sortDate.getTime() - a._sortDate.getTime()
            )
            .slice(0, 30)
            .map(({ _sortDate, ...activity }) =>
                normalizeData(activity)
            );

        return res.status(200).json(result);

    } catch (error) {
        return sendServerError(
            res,
            "Recent activity database error",
            error
        );
    }
});

// =====================================
// EXPORT ROUTER
// =====================================

module.exports = router;
