
const jwt = require("jsonwebtoken");

// Get JWT secret from Backend/.env
const JWT_SECRET = process.env.JWT_SECRET;

// Check whether JWT secret is configured
if (!JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured.");
}

// =====================================
// AUTHENTICATION MIDDLEWARE
// =====================================

const authMiddleware = (req, res, next) => {

    // Get token from Authorization header
    const authHeader = req.headers.authorization;

    // No token provided
    if (!authHeader) {
        return res.status(401).json({
            message: "Access denied. No token provided."
        });
    }

    // Expected format: Bearer <token>
    const token = authHeader.split(" ")[1];

    if (!token) {
        return res.status(401).json({
            message: "Access denied. Invalid token format."
        });
    }

    try {

        // Verify JWT token
        const decoded = jwt.verify(token, JWT_SECRET);

        // Store logged-in user's information
        req.user = decoded;

        // Continue to the requested API
        next();

    } catch (error) {

        return res.status(401).json({
            message: "Invalid or expired token."
        });
    }
};

// =====================================
// EXPORT MIDDLEWARE
// =====================================

module.exports = authMiddleware;
