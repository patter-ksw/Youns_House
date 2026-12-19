// Vercel Serverless Function
// Provides Supabase connection configuration at /config and /api/config.
// Set SUPABASE_URL and SUPABASE_KEY in Vercel Project Settings > Environment Variables.

module.exports = function handler(req, res) {
    const supabaseUrl = process.env.SUPABASE_URL || '';
    const supabaseKey = process.env.SUPABASE_KEY || '';

    res.status(200).json({
        SUPABASE_URL: supabaseUrl,
        SUPABASE_KEY: supabaseKey,
    });
};
