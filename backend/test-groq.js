require('dotenv').config();

const OpenAI = require('openai');

const client = new OpenAI({
    apiKey: process.env.GROQ_API_KEY,
    baseURL: 'https://api.groq.com/openai/v1',
});

async function main() {
    console.log('Testing Groq...');

    const response = await client.chat.completions.create({
        model: 'llama-3.1-8b-instant',
        messages: [
        {
            role: 'user',
            content: 'Translate to English: Hola, estoy probando mi traductor.',
        },
        ],
        temperature: 0.2,
    });

    console.log(response.choices[0].message.content);
}

main().catch(console.error);