require("dotenv").config();

const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

// Import routes
const lostItemRoutes = require("./routes/lostItems");
const foundItemRoutes = require("./routes/foundItems");
const authRoutes = require("./routes/auth");
const claimsRoutes = require("./routes/claims");
const adminRoutes = require("./routes/admin");
const profileRoutes = require("./routes/profile");
const paymentsRoutes = require("./routes/payments");

// CORS configuration
const allowedOrigins = [
    "http://localhost:3000",
    "http://127.0.0.1:5500",
    "https://campus-lost-and-found-53c34.web.app",
    "https://campus-lost-and-found-53c34.firebaseapp.com"
];

app.use((req, res, next) => {
    const origin = req.headers.origin;

    if (allowedOrigins.includes(origin)) {
        res.header("Access-Control-Allow-Origin", origin);
    }

    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.header("Access-Control-Allow-Credentials", "true");

    if (req.method === "OPTIONS") {
        return res.sendStatus(204);
    }

    next();
});

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static uploads
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// Backend status
app.get("/", (req, res) => {
    res.send("Campus Lost & Found Backend is Running!");
});

// API routes
app.use("/api/auth", authRoutes);
app.use("/api/lost-items", lostItemRoutes);
app.use("/api/found-items", foundItemRoutes);
app.use("/api/claims", claimsRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/profile", profileRoutes);

// SSLCommerz payment routes
app.use("/api/payments", paymentsRoutes);

// Start server
app.listen(PORT, "0.0.0.0", () => {
    console.log(`Campus Lost & Found Backend running on port ${PORT}`);
});