if (process.env.ADMIN_ID || process.env.ADMIN_PASSWORD) {
  void import("./setup");
} else {
  console.log("Bootstrap admin dilewati karena variabel admin tidak disetel.");
}
