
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
        landlordDashboard: path.resolve(
          __dirname,
          "public/landlord-dashboard.html"
        ),
        messages: path.resolve(
          __dirname,
          "public/messages.html"
        )
      }
    }
  }
});
