const path = require("path");

module.exports = {
  content: [
    path.join(__dirname, "index.html"),
    path.join(__dirname, "../registration/*.{html,js}"),
    path.join(__dirname, "js/**/*.js")
  ],
  theme: {
    extend: {}
  },
  plugins: []
};
