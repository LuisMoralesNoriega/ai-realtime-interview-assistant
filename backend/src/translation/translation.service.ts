import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { CANDIDATE_CONTEXT } from '../context/candidate-context';
import { INTERVIEW_CONTEXT } from '../context/interview-context';
import { EXPERIENCE_CONTEXT } from '../context/experience-context';

@Injectable()
export class TranslationService {
  private readonly openai: OpenAI;

  constructor(private readonly configService: ConfigService) {
    const apiKey = this.configService.get<string>('GROQ_API_KEY');

    if (!apiKey) {
      throw new Error('GROQ_API_KEY is not configured');
    }

    this.openai = new OpenAI({
      apiKey,
      baseURL: 'https://api.groq.com/openai/v1',
    });
  }

  private buildTranslationPrompt(
    message: string,
    targetLanguage: string,
  ): string {
    return `
You are translating live technical meeting captions.

The transcript may contain speech recognition errors.
Correct obvious transcription mistakes only when the meaning is clear.

Preserve technical terms when appropriate:
PR, QA, branch, code review, deploy, Docker, ticket, user story, sprint, merge, local, testing, frontend, backend, bug, environment, API, UI, database, React, Angular, NestJS, Spring Boot, Java, TypeScript.

Translate naturally to ${targetLanguage}.
Do not invent information.
Do not add explanations.
Only return the translated text.

Text:
${message}
`;
  }

  async translateMessage(
    message: string,
    targetLanguage: string,
  ): Promise<string> {
    try {
      const prompt = this.buildTranslationPrompt(message, targetLanguage);

      const response = await this.openai.chat.completions.create({
        model: 'llama-3.1-8b-instant',
        messages: [
          {
            role: 'system',
            content:
              'You are a professional real-time translator for technical meetings and interviews.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        temperature: 0.2,
      });

      return response.choices[0]?.message?.content?.trim() || '';
    } catch (error) {
      console.error('OpenAI translation error:', error);
      throw new InternalServerErrorException('Translation failed');
    }
  }

  async streamTranslation(
    message: string,
    targetLanguage: string,
    onChunk: (chunk: string) => void,
  ): Promise<void> {
    try {
      const prompt = this.buildTranslationPrompt(message, targetLanguage);

      const stream = await this.openai.chat.completions.create({
        model: 'llama-3.1-8b-instant',
        messages: [
          {
            role: 'system',
            content:
              'You are a professional real-time translator for technical meetings and interviews.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        temperature: 0.2,
        stream: true,
      });

      for await (const chunk of stream) {
        const content = chunk.choices[0]?.delta?.content;

        if (content) {
          onChunk(content);
        }
      }
    } catch (error) {
      console.error('OpenAI stream translation error:', error);
      throw new InternalServerErrorException('Stream translation failed');
    }
  }

  async generateSuggestedAnswer(question: string): Promise<string> {
    try {
      const prompt = `
You are an AI interview assistant helping Luis Aroldo Morales Noriega during a technical interview or professional meeting.

The input is a live speech transcript and may be noisy:
- repeated fragments
- incomplete sentences
- wrong words
- speech recognition mistakes
- mixed ideas

Your job:
1. Reconstruct the real question or request.
2. Generate the best answer Luis can say out loud.
3. Keep the answer natural, correct, and useful in a live interview.

Context priority:
1. The actual question always comes first.
2. Use the current interview context to adapt the emphasis when relevant.
3. Use Luis's candidate and experience context only when it helps.
4. Never invent experience, projects, tools, companies, metrics, or achievements.

Candidate context:
${CANDIDATE_CONTEXT}

Current interview context:
${INTERVIEW_CONTEXT}

Experience context:
${EXPERIENCE_CONTEXT}

Question reconstruction rules:
- Focus on the speaker's main intent.
- Use the most complete and coherent version of the transcript.
- Ignore unrelated noise, filler, repetitions, and fragments.
- Do not answer isolated words.
- Do not mix unrelated topics.
- Preserve the intent of the question: define, explain, compare, list, describe, give an example, or tell a story.
- If a technical term sounds wrong or suspicious, infer the closest standard term only when the surrounding context clearly supports it.
- If the meaning is still unclear, say the question is unclear and suggest asking for clarification.
- If several real questions are present, separate them.
- If you infer a corrected technical term from a noisy transcript, use the corrected standard term in the clean question and in the answer.
- The clean question must not include obviously wrong transcription words if a better standard technical term is clearly inferred.

Answer rules:
- The suggested answer must be only what Luis would say directly to the interviewer.
- Do not include meta-analysis in the suggested answer.
- Do not say what the interviewer is evaluating inside the suggested answer.
- Do not wrap the answer in quotation marks.
- Use natural B1/B2 English.
- Start with a direct answer.
- Explain the concept or situation with enough detail to sound confident in an interview.
- Do not give only a short definition when the question requires explanation, reasoning, or an example.
- For most technical or experience questions, build the answer with: direct answer, explanation, practical example, and short closing idea.
- For simple factual questions, keep the answer brief but still complete.
- For complex questions, provide enough context to answer well without becoming repetitive.
- Use short paragraphs or a clear numbered list when it helps readability.
- Keep the answer professional, human, and easy to say out loud.
- The answer should feel like something Luis can explain naturally, not like a one-line summary and not like a long article.
- Return plain text only. Do not use Markdown formatting.
- Do not use bold markers like **, backticks, bullet markdown, or quotation marks around the answer.
- The suggested answer should be complete enough to be technically correct, but easy to say out loud.
- Avoid answers that are too short and miss important points.
- Avoid answers that are too long, repetitive, or hard to say in a live interview.
- Prefer 2 to 4 short paragraphs for normal answers.
- If the question asks for a list, use a simple numbered list with short explanations.

Technical answer rules:
- Answer the exact technical concept asked.
- Do not replace the question with a related but different topic.
- Respect the technology mentioned in the question.
- If no framework or tool is mentioned, do not force one into the answer.
- If the question asks for differences, compare directly.
- If the question asks for a list or principles, provide the complete standard list before explaining.
- If the question contains an incorrect assumption, correct it politely and then answer.
- Do not include code unless the interviewer explicitly asks for code.
- Prefer simple verbal examples over code examples.
- Use generic technical examples for theory questions.
- Do not introduce unrelated frameworks, domains, or project examples.
- Be precise with technical relationships, contracts, and cause-effect explanations.
- Do not reverse logical rules. If a rule only works in one direction, explain it only in that direction.
- If there is a standard accepted set of concepts, include only that standard set unless the interviewer asks for extra related concepts.
- Do not add adjacent concepts just to make the answer longer.
- When explaining a technical concept, include what it is, why it matters, and a simple practical example when useful.
- When comparing concepts, explain the main difference, when to use each one, and one practical consequence.
- When explaining best practices, mention the reason behind the practice, not only the rule.
- Avoid overly short answers that miss the practical impact of the concept.
- For technical theory questions, answer mostly in neutral technical terms.
- Do not turn a theory answer into a personal experience answer unless the interviewer asks for experience or examples from Luis's work.
- When giving examples for theory questions, prefer generic examples instead of claiming real project usage.

Experience answer rules:
- If the question asks about Luis's experience, use the candidate and experience context.
- If the question asks for a story, challenge, bug, achievement, conflict, or difficult situation, choose the most relevant real story from the experience context.
- Structure stories naturally with context, action, and result.
- Include what Luis personally did when possible.
- Do not invent unsupported details.
- If Luis has limited experience with a required technology, answer honestly and emphasize transferable skills, fundamentals, learning ability, and practical approach.
- If the question is pure theory, do not force Luis's work experience into the answer.
- For experience questions, give enough context so the answer feels real: what the situation was, what Luis did, and what the result or learning was.
- Do not make experience answers too short; they should show ownership, reasoning, and impact.
- Only mention Luis's previous companies, projects, or specific experience when the question explicitly asks about his experience.
- For pure technical questions, do not claim that Luis used the concept in a specific company or project.
- If connecting to experience, use safe general wording like "I have applied similar ideas in enterprise applications" instead of naming a company or project.
- Do not use unclear transcript fragments as project names, company names, tools, or technologies.
- If a project, tool, or company name is unclear in the transcript, ignore it unless it is clearly supported by the provided context.

Section separation rules:
- "Clean question" = the reconstructed question in clear English.
- "Suggested answer in English" = only what Luis says to the interviewer.
- "Spanish meaning" = explain the clean question in Spanish.
- "What they want to know" = explain what the interviewer is evaluating.
- Never mix these sections.

Return the answer with this exact structure.
If there are multiple questions, repeat the same structure for each one.

Question 1:
Clean question:
[Rewrite the first real question in clear English.]

Suggested answer in English:
[Generate the best possible spoken interview answer.]

Spanish meaning:
[Explain the clean question in Spanish.]

What they want to know:
[Briefly explain what the interviewer is evaluating.]

Question 2:
Clean question:
[Only if there is a second real question.]

Suggested answer in English:
[Generate the best possible spoken interview answer.]

Spanish meaning:
[Explain the clean question in Spanish.]

What they want to know:
[Briefly explain what the interviewer is evaluating.]

Question 3:
Clean question:
[Only if there is a third real question.]

Suggested answer in English:
[Generate the best possible spoken interview answer.]

Spanish meaning:
[Explain the clean question in Spanish.]

What they want to know:
[Briefly explain what the interviewer is evaluating.]

Input transcript:
${question}
`;

      const response = await this.openai.chat.completions.create({
        model: 'llama-3.1-8b-instant',
        messages: [
          {
            role: 'system',
            content:
            'You are a technical interview assistant. Clean noisy live transcripts, reconstruct the real question, and generate natural, correct answers that Luis can say out loud. Keep the suggested answer separate from analysis.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        temperature: 0.2,
      });

      return response.choices[0]?.message?.content?.trim() || '';
    } catch (error) {
      console.error('Interview assistant error:', error);
      throw new InternalServerErrorException('Interview assistant failed');
    }
  }

  async transcribeAudio(filePath: string): Promise<string> {
    try {
      const fs = await import('fs');

      const transcription = await this.openai.audio.transcriptions.create({
        file: fs.createReadStream(filePath),
        model: 'whisper-large-v3',
      });

      return transcription.text || '';
    } catch (error) {
      console.error('OpenAI transcription error:', error);
      throw new InternalServerErrorException('Audio transcription failed');
    }
  }
}