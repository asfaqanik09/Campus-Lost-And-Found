
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { db } = require("../config/firebase");
const { FieldValue } = require("firebase-admin/firestore");

const router = express.Router();

// JWT secret from environment variables.
// Keep the existing secret in your local Backend/.env file.
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured.");
}

// =====================================
// REGISTER
// =====================================

router.post("/register", async (req, res) => {
    try {
        const { name, email, password } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({
                message: "Please provide name, email and password"
            });
        }

        const existingUser = await db
            .collection("users")
            .where("email", "==", email)
            .limit(1)
            .get();

        if (!existingUser.empty) {
            return res.status(400).json({
                message: "User already exists"
            });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const role = "user";

        const counterRef = db.collection("counters").doc("users");

        const newUserId = await db.runTransaction(async (transaction) => {
            const counterDoc = await transaction.get(counterRef);

            const lastId = counterDoc.exists
                ? counterDoc.data().lastId
                : 7;

            const nextId = Number(lastId) + 1;

            transaction.set(counterRef, {
                lastId: nextId
            });

            return nextId;
        });

        const userData = {
            id: newUserId,
            name: name,
            email: email,
            password: hashedPassword,
            role: role,
            created_at: FieldValue.serverTimestamp()
        };

        await db.collection("users")
            .doc(String(newUserId))
            .set(userData);

        return res.status(201).json({
            message: "Registration successful!",
            user: {
                id: newUserId,
                name: name,
                email: email,
                role: role
            }
        });

    } catch (error) {
        console.error("Registration error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// LOGIN
// =====================================

router.post("/login", async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                message: "Please provide email and password"
            });
        }

        const userSnapshot = await db
            .collection("users")
            .where("email", "==", email)
            .limit(1)
            .get();

        if (userSnapshot.empty) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        const userDoc = userSnapshot.docs[0];
        const user = userDoc.data();

        const isPasswordCorrect = await bcrypt.compare(
            password,
            user.password
        );

        if (!isPasswordCorrect) {
            return res.status(401).json({
                message: "Incorrect password"
            });
        }

        const token = jwt.sign(
            {
                id: user.id,
                email: user.email,
                role: user.role
            },
            JWT_SECRET,
            {
                expiresIn: "1h"
            }
        );

        return res.status(200).json({
            message: "Login successful!",
            token: token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role
            }
        });

    } catch (error) {
        console.error("Login error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
});

// =====================================
// EXPORT ROUTER
// =====================================

module.exports = router;
