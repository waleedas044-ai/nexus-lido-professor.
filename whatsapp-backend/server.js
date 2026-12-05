import express from "express";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));

app.get("/health", (_request, response) => {
  response.set("Cache-Control", "no-store");
  response.json({
    status: "ok",
    service: "nexus-whatsapp-backend",
    stage: "container-foundation",
    whatsappConnected: false
  });
});

app.all("*", (_request, response) => {
  response.status(404).json({
    error: "This WhatsApp backend endpoint is not implemented yet."
  });
});

const port = Number(process.env.PORT || 3000);
app.listen(port, "0.0.0.0", () => {
  console.log(`NEXUS WhatsApp backend listening on ${port}`);
});
