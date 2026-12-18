"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.authenticate = void 0;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const db_1 = require("../utils/db");
const jwt_1 = require("../utils/jwt");
const authenticate = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Unauthorized: No token provided' });
        return;
    }
    const token = authHeader.split(' ')[1];
    let decoded;
    try {
        decoded = jsonwebtoken_1.default.verify(token, (0, jwt_1.getJwtSecret)());
        if (!decoded?.userId)
            throw new Error('Invalid token payload');
    }
    catch {
        res.status(401).json({ error: 'Unauthorized: Invalid token' });
        return;
    }
    try {
        const user = await db_1.prisma.user.findUnique({
            where: { id: decoded.userId },
            select: { tokenVersion: true },
        });
        if (!user || user.tokenVersion !== (decoded.tokenVersion ?? 0)) {
            res.status(401).json({ error: 'Unauthorized: Invalid token' });
            return;
        }
    }
    catch (error) {
        console.error('Authenticate Error:', error);
        res.status(500).json({ error: 'Failed to authenticate' });
        return;
    }
    req.userId = decoded.userId;
    next();
};
exports.authenticate = authenticate;
