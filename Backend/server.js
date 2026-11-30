
require("dotenv").config();

const express = require("express");
const path = require("path");

const app = express();

// Cloud Run provides PORT automatically.
// Local development uses port 3000.
const PORT = process.env.PORT || 3000;

// =====================================
// IMPORT ROUTES
// =====================================

const lostItemRoutes = require("./routes/lostItems");
const foundItemRoutes = require("./routes/foundItems");
const authRoutes = require("./routes/auth");
const claimsRoutes = require("./routes/claims");
const adminRoutes = require("./routes/admin");
const profileRoutes = require("./routes/profile");

// =====================================
// MIDDLEWARE
// =====================================

// Allow Frontend to connect with Backend
app.use((req, res, next) => {
    const allowedOrigins = [
        "http://localhost:5500",
        "http://127.0.0.1:5500",

        // Firebase Hosting domains
        "https://campus-lost-and-found-53c34.web.app",
        "https://campus-lost-and-found-53c34.firebaseapp.com"
    ];

    const origin = req.headers.origin;

    if (allowedOrigins.includes(origin)) {
        res.header("Access-Control-Allow-Origin", origin);
        res.header("Vary", "Origin");
    }

    res.header(
        "Access-Control-Allow-Methods",
        "GET, POST, PUT, PATCH, DELETE, OPTIONS"
    );

    res.header(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization"
    );

    if (req.method === "OPTIONS") {
        return res.sendStatus(204);
    }

    next();
});

// Allow JSON data
app.use(express.json());

// Allow uploaded images to be accessed
app.use(
    "/uploads",
    express.static(path.join(__dirname, "uploads"))
);

// =====================================
// HOME ROUTE
// =====================================

app.get("/", (req, res) => {
    res.send("Campus Lost & Found Backend is Running!");
});

// =====================================
// API ROUTES
// =====================================

app.use("/api/auth", authRoutes);
app.use("/api/lost-items", lostItemRoutes);
app.use("/api/found-items", foundItemRoutes);
app.use("/api/claims", claimsRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/profile", profileRoutes);

// =====================================
// START SERVER
// =====================================

app.listen(PORT, "0.0.0.0", () => {
    console.log(
        `Campus Lost & Found Backend is running on port ${PORT}`
    );
});
