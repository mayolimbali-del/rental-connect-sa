const { defineConfig } = require("vite");
const path = require("path");

module.exports = defineConfig({
  root: "public",

  build: {
    outDir: "../dist",
    emptyOutDir: true,

    rollupOptions: {
      input: {
        main: path.resolve(__dirname, "public/index.html"),
        property: path.resolve(__dirname, "public/property.html"),
        landlordPortal: path.resolve(
          __dirname,
          "public/landlord-portal.html"
        ),
        landlordDashboard: path.resolve(
          __dirname,
          "public/landlord-dashboard.html"
        ),
        messages: path.resolve(
          __dirname,
          "public/messages.html"
        ),
        tenantDashboard: path.resolve(
          __dirname,
          "public/tenant-dashboard.html"
        ),
        adminDashboard: path.resolve(__dirname, "public/admin.html"),
        guestChat: path.resolve(__dirname, "public/guest-chat.html"),
        propertyPartnerMessages: path.resolve(__dirname, "public/property-partner-messages.html")
      }
    }
  }
});
