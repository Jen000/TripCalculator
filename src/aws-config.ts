import { Amplify } from "aws-amplify";

Amplify.configure({
  Auth: {
    Cognito: {
      userPoolId: "us-east-1_qj8nOIZuj",
      userPoolClientId: "1v6og8u0k8cjt7danhv9ab82at",

      loginWith: {
        email: false,
        username: true,
      },
    },
  },
});
