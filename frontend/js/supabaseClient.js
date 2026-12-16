// Supabase Client Configuration
const SUPABASE_URL = "https://nodwynlqtqtmzqjhvnns.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5vZHd5bmxxdHF0bXpxamh2bm5zIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIxMzk1NDksImV4cCI6MjEwNzcxNTU0OX0.0zARYGuUfXhOSj9JPEMNPWy3vGciJeCFTUh0u6eehJg";

// Global App Configuration
const APP_CONFIG = {
  allowedDomains: ["pwioi.com", "pw.live"],
  allowedDomain: "pwioi.com",
  googleClientId: "163420756626-dbadvu3ab0mmpps3sk4mtnpjp4c2vh4p.apps.googleusercontent.com",
  upiId: "payalyadav210106@okaxis",
  upiPayeeName: "Payal Yadav / Hydrogen",
  guestFee: 500,
  cloudinaryCloudName: "",
  cloudinaryUploadPreset: ""
};

// Initialize Supabase Client
var supabase = (window.supabase && typeof window.supabase.createClient === 'function')
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    })
  : window.supabase;

window.supabaseClient = supabase;
