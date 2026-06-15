// test-assessment-api.js
// Run this script using: node test-assessment-api.js
// This simulates an external app sending a coding test to the playground.

async function runTest() {
  console.log("1. Simulating an external LMS creating a coding test...");
  
  const createResponse = await fetch('http://127.0.0.1:4000/api/assessments/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      language: "python",
      instructions: "Write a function called `reverse_string(s)` that takes a string `s` and returns it reversed. Do not use built-in reverse functions.",
      test_suite: "Assert that reverse_string('hello') == 'olleh'. Assert that reverse_string('world') == 'dlrow'."
    })
  });
  
  const data = await createResponse.json();
  console.log("\n✅ Assessment Created Successfully!");
  console.log("Workspace ID:", data.workspaceId);
  console.log("\n🔗 Your External App should redirect the user to this URL:");
  console.log(data.url);
  
  console.log("\n2. The Playground has automatically generated a README.md file in that workspace with the instructions.");
  
  console.log("\n3. When the user clicks 'Submit', your External App can poll the result using:");
  console.log(`curl http://localhost:4000/api/assessments/${data.workspaceId}/result`);
}

runTest().catch(console.error);
