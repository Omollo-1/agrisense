export type RootStackParams = {
  SignIn: { verifiedEmail?: string } | undefined;
  Register: undefined;
  VerifyEmail: { email: string };
  Dashboard: undefined;
};
