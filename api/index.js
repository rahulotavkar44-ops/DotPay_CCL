import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import 'dotenv/config';
import bcrypt from 'bcrypt';
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.use(cors());
app.use(express.json());

// CRITICAL FIX: Changed '../frontend' to '../public' to match your Vercel structure
app.use(express.static(path.join(__dirname, '../public')));

const client = new DynamoDBClient({
    region: process.env.AWS_REGION,
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
});
const docClient = DynamoDBDocumentClient.from(client);

// --- MERCHANT AUTHENTICATION ---

// Signup Route
app.post('/api/signup', async (req, res) => {
    const { email, password, name } = req.body;
    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        const signupCmd = new PutCommand({
            TableName: "DotPay_users",
            Item: {
                Email: email,
                Password: hashedPassword,
                MerchantName: name,
                ApiKey: `pk_test_${Math.random().toString(36).substr(2, 9)}`,
                CreatedAt: new Date().toISOString()
            },
            ConditionExpression: "attribute_not_exists(Email)"
        });
        await docClient.send(signupCmd);
        res.status(201).json({ success: true, message: "Account created" });
    } catch (err) {
        const msg = err.name === 'ConditionalCheckFailedException' ? "Email already exists" : "Signup failed";
        res.status(400).json({ success: false, message: msg });
    }
});

// Login Route
app.post('/api/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        const getCmd = new GetCommand({
            TableName: "DotPay_users",
            Key: { Email: email }
        });
        const { Item } = await docClient.send(getCmd);
        
        if (!Item) return res.status(404).json({ success: false, message: "User not found" });

        const isMatch = await bcrypt.compare(password, Item.Password);
        if (isMatch) {
            res.json({ 
                success: true, 
                merchantName: Item.MerchantName, 
                apiKey: Item.ApiKey 
            });
        } else {
            res.status(401).json({ success: false, message: "Invalid credentials" });
        }
    } catch (err) {
        res.status(500).json({ success: false, message: "Login error" });
    }
});

// --- TRANSACTION RECORDING ---
app.post('/api/transaction', async (req, res) => {
    const {
        MerchantKey,
        CustomerEmail,
        Amount,
        Status,
        transactionId,
        Date,
        message
    } = req.body;

    try {
        const putCmd = new PutCommand({
            TableName: "DotPay_Transactions",
            Item: {
                MerchantKey,
                CustomerEmail,
                Amount: Amount.toString(),
                Status,
                transactionId: transactionId || null,
                Date: Date || new Date().toISOString(),
                message: message || null
            }
        });
        await docClient.send(putCmd);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// --- CORE DASHBOARD STATS ---
app.get('/api/merchant/dashboard-stats', async (req, res) => {
    const { apiKey } = req.query;

    try {
        const transCmd = new ScanCommand({ 
            TableName: "DotPay_Transactions",
            FilterExpression: "MerchantKey = :key",
            ExpressionAttributeValues: { ":key": apiKey }
        });
        const { Items } = await docClient.send(transCmd);

        const totalVolume = Items
            .filter(t => t.Status === "Success")
            .reduce((sum, t) => sum + parseFloat(t.Amount), 0);

        const recentTrans = Items
            .sort((a, b) => new Date(b.Date) - new Date(a.Date))
            .slice(0, 5);

        res.json({ success: true, totalVolume, recentTransactions: recentTrans });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// CRITICAL FIX: Export the app instead of using app.listen()
// Vercel handles the server execution for you.
export default app;