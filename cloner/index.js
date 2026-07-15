require('dotenv').config();
const { app } = require('./server');

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🌐 Dashboard at http://localhost:${PORT}`);
  console.log(`✅ Ready — open your browser and fill in the form`);
});